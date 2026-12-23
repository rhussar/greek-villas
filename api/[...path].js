import { handleApi } from "../server/router.js";

export const config = {
  runtime: "nodejs",
  maxDuration: 15,
};

export async function GET(request) {
  return handleApi(request);
}

export async function POST(request) {
  return handleApi(request);
}
