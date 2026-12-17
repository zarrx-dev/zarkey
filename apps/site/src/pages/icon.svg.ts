import type { APIRoute } from "astro";
import { iconSvg, toBody } from "../lib/icons";

export const GET: APIRoute = async () =>
  new Response(toBody(await iconSvg()), {
    headers: { "Content-Type": "image/svg+xml" },
  });
