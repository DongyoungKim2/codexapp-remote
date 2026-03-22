import { notFound } from "next/navigation";

import { LiveThreadClient } from "../../../components/live-thread-client";
import { getRuntimeOptions, getThreadDetail } from "../../../lib/api";

type ThreadPageProps = {
  params: Promise<{ id: string }>;
};

export default async function ThreadPage({ params }: ThreadPageProps) {
  const { id } = await params;

  try {
    const [thread, runtimeOptions] = await Promise.all([
      getThreadDetail(id),
      getRuntimeOptions()
    ]);

    return <LiveThreadClient initialThread={thread} runtimeOptions={runtimeOptions} />;
  } catch {
    notFound();
  }
}
