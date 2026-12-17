import type { APIRoute } from "astro";
import { iconPng, toBody } from "../lib/icons";

export const GET: APIRoute = async () =>
  new Response(toBody(await iconPng(180)), {
    headers: { "Content-Type": "image/png" },
  });
