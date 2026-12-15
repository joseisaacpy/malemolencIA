import { createMetadata } from "@/lib/metadata";
import { LabClient } from "./lab/_components/lab-client";

export const metadata = createMetadata({
  title: "Lab",
  path: "/",
  noIndex: true,
});

export default function HomePage() {
  return <LabClient />;
}
