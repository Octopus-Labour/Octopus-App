"use server";

import { verifySession } from "@/lib/dal";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface ContainerPhotoLinks {
  empty: string | null;
  number: string | null;
  error: string | null;
}

// Short-lived links to a container's checklist photos (private
// "container-photos" bucket; Storage RLS lets admin/operations read, 0019).
export async function getContainerPhotoLinks(jobId: string): Promise<ContainerPhotoLinks> {
  await verifySession();
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("container_checklists")
    .select("empty_photo_path, number_photo_path")
    .eq("job_id", jobId)
    .maybeSingle<{ empty_photo_path: string | null; number_photo_path: string | null }>();
  if (error) return { empty: null, number: null, error: error.message };
  if (!data) return { empty: null, number: null, error: "No photos yet." };

  async function sign(path: string | null) {
    if (!path) return null;
    const { data: signed, error: signError } = await supabase.storage
      .from("container-photos")
      .createSignedUrl(path, 60 * 60);
    if (signError) throw new Error(signError.message);
    return signed.signedUrl;
  }

  try {
    const [empty, number] = await Promise.all([sign(data.empty_photo_path), sign(data.number_photo_path)]);
    return { empty, number, error: null };
  } catch (e) {
    return { empty: null, number: null, error: e instanceof Error ? e.message : "Couldn't load the photos." };
  }
}
