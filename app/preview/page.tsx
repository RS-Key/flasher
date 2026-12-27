import type { Metadata } from "next";
import { socialMetadata } from "../social";
import { FlasherApp } from "../flasher-app";

export const metadata: Metadata = {
  title: "Preview Builds",
  ...socialMetadata({
    title: "Preview builds · RS-Key Web Flasher",
    description: "Try unreleased firmware from a pull request or the main branch on a test board.",
    path: "/preview",
    image: "/og-preview.png",
    alt: "RS-Key firmware preview builds and a Token2 Pico USB key.",
  }),
};

export default function PreviewPage() {
  return <FlasherApp initialPage="previews" />;
}
