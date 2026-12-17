import type { APIRoute, GetStaticPaths } from "astro";
import { iconPng, toBody } from "../lib/icons";

export const getStaticPaths: GetStaticPaths = () => [
  { params: { size: "192" } },
  { params: { size: "512" } },
];

export const GET: APIRoute = async ({ params }) =>
  new Response(toBody(await iconPng(Number(params["size"]))), {
    headers: { "Content-Type": "image/png" },
  });
