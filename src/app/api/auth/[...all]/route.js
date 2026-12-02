// Better Auth endpoints (/api/auth/*).
import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth.js";

export async function GET(request) {
  return toNextJsHandler(getAuth()).GET(request);
}

export async function POST(request) {
  return toNextJsHandler(getAuth()).POST(request);
}
