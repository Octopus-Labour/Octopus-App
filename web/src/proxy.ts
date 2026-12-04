import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refreshes the auth session cookie if needed — required for Server
  // Components, which can only read cookies, not write them. getClaims()
  // refreshes an expiring session like getUser() did, but verifies the JWT
  // locally instead of calling Supabase Auth on every request.
  await supabase.auth.getClaims();

  return response;
}

export const config = {
  // Skip static files and the mobile app's API (PIN-based, no cookies).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/mobile/).*)"],
};
