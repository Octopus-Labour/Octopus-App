import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { containerCheckDigitOk, normaliseContainerNumber } from "@/lib/container-number";

// Container checklist photos from the mobile app (migration 0019).
//
// Staff sign in to the phone with a PIN and have no Supabase Auth session,
// so they can't upload to Storage directly. The phone sends the photo here
// with its staff session token; the token is checked in SQL
// (container_job_staff: valid session, rostered on that container's shift,
// job not finalised) before anything is stored. Only then is the
// service-role client used, to write to the private container-photos bucket
// and record the photo (record_container_photo, service_role only).
//
// For the container-number photo, Claude reads the number off the photo and
// the database compares it with the number the team member typed.

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const RequestSchema = z.object({
  token: z.string().uuid(),
  jobId: z.string().uuid(),
  kind: z.enum(["empty", "number"]),
  imageBase64: z.string().min(100),
  mediaType: z.enum(["image/jpeg", "image/png"]).default("image/jpeg"),
  typedNumber: z.string().max(40).optional(),
});

const ReadingSchema = z.object({
  container_number: z
    .string()
    .nullable()
    .describe("The full container number exactly as printed, or null if it can't be read with confidence"),
});

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

async function readContainerNumber(imageBase64: string, mediaType: "image/jpeg" | "image/png") {
  if (!process.env.ANTHROPIC_API_KEY) return null; // not set up yet: falls back to the manual check
  const client = new Anthropic();
  try {
    const response = await client.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(ReadingSchema) },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
            {
              type: "text",
              text:
                "This photo was taken by a warehouse worker to record a shipping container's ID number. " +
                "Container numbers (ISO 6346) are 4 letters (the 4th is usually U, J or Z) followed by 6 digits " +
                "and a check digit, which is often printed in a box. They may be printed horizontally or " +
                "vertically on the door or side. Read the container number from the photo. Return it with no " +
                "spaces. If no container number is visible, or you can't read every character with confidence, " +
                "return null rather than guessing.",
            },
          ],
        },
      ],
    });
    if (response.stop_reason === "refusal") return null;
    return normaliseContainerNumber(response.parsed_output?.container_number);
  } catch (e) {
    // A failed reading isn't fatal: the photo is kept and the phone asks the
    // team member to confirm the number by hand.
    console.error("container number reading failed", e instanceof Anthropic.APIError ? e.status : "", e);
    return null;
  }
}

export async function POST(request: Request) {
  let body: z.infer<typeof RequestSchema>;
  try {
    body = RequestSchema.parse(await request.json());
  } catch {
    return jsonError("Invalid request", 400);
  }

  const admin = createSupabaseAdminClient();

  // 1. Who is this, and may they add photos to this container?
  const { error: authError } = await admin.rpc("container_job_staff", {
    p_token: body.token,
    p_job_id: body.jobId,
  });
  if (authError) return jsonError(authError.message, 403);

  const typedNumber = normaliseContainerNumber(body.typedNumber);
  if (body.kind === "number" && !typedNumber) return jsonError("Enter the container number first", 400);

  const bytes = Buffer.from(body.imageBase64, "base64");
  if (bytes.length > MAX_PHOTO_BYTES) return jsonError("Photo is too large. Please retake it.", 413);

  // 2. Store the photo. A new file per attempt keeps earlier ones for review.
  const ext = body.mediaType === "image/png" ? "png" : "jpg";
  const path = `${body.jobId}/${body.kind}-${Date.now()}.${ext}`;
  const { error: uploadError } = await admin.storage
    .from("container-photos")
    .upload(path, bytes, { contentType: body.mediaType, upsert: false });
  if (uploadError) return jsonError(`Couldn't save the photo: ${uploadError.message}`, 500);

  // 3. Read the number off the photo.
  const detectedNumber = body.kind === "number" ? await readContainerNumber(body.imageBase64, body.mediaType) : null;

  // 4. Record it. The database works out whether the numbers match.
  const { data, error: recordError } = await admin.rpc("record_container_photo", {
    p_token: body.token,
    p_job_id: body.jobId,
    p_kind: body.kind,
    p_path: path,
    p_typed_number: typedNumber,
    p_detected_number: detectedNumber,
  });
  if (recordError) return jsonError(recordError.message, 400);

  const row = (data as { detected_number: string | null; typed_number: string | null; number_matches: boolean | null }[] | null)?.[0];
  return Response.json({
    detectedNumber: body.kind === "number" ? (row?.detected_number ?? null) : null,
    typedNumber: row?.typed_number ?? null,
    matches: body.kind === "number" ? (row?.number_matches ?? false) : null,
    checkDigitOk: body.kind === "number" ? containerCheckDigitOk(row?.typed_number) : null,
  });
}
