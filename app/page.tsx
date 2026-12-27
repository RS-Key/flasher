import type { Metadata } from "next";
import { FlasherApp } from "./flasher-app";

export const metadata: Metadata = {
  description: "Install RS-Key firmware on an RP2350 device over USB.",
};

export default function Home() {
  return <FlasherApp initialPage="releases" />;
}
