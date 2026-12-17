import type { APIRoute } from "astro";
import { iconIco, toBody } from "../lib/icons";

export const GET: APIRoute = async () =>
  new Response(toBody(await iconIco(32)), {
    headers: { "Content-Type": "image/x-icon" },
  });
