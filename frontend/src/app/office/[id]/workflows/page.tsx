import { Suspense } from "react";
import { WorkflowScreen } from "@/features/office-floor";

async function Workflows({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WorkflowScreen officeId={Number(id)} />;
}

export default function Page({ params }: PageProps<"/office/[id]/workflows">) {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center text-ink-soft">워크플로우 펼치는 중… 🧩</div>}>
      <Workflows params={params} />
    </Suspense>
  );
}
