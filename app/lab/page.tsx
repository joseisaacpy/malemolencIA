import { createMetadata } from "@/lib/metadata";

import { LabClient } from "./_components/lab-client";

// Página DESCARTÁVEL da Etapa 1 (teste de viabilidade). Some na Etapa 2.
export const metadata = createMetadata({
  title: "Lab",
  path: "/lab",
  noIndex: true,
});

export default function LabPage() {
  return <LabClient />;
}
