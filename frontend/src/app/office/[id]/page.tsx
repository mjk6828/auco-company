import { Suspense } from "react";
import { OfficeView } from "@/features/office-floor";

async function Office({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <OfficeView officeId={Number(id)} />;
}

export default function Page({ params }: PageProps<"/office/[id]">) {
  return (
    <Suspense fallback={<div className="flex flex-1 items-center justify-center text-ink-soft">사무실 문 여는 중… 🔑</div>}>
      <Office params={params} />
    </Suspense>
  );
}
