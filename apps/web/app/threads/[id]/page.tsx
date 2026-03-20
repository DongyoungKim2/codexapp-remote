import { notFound } from "next/navigation";

import { LiveThreadClient } from "../../../components/live-thread-client";
import { getThreadDetail } from "../../../lib/api";

type ThreadPageProps = {
  params: Promise<{ id: string }>;
};

export default async function ThreadPage({ params }: ThreadPageProps) {
  const { id } = await params;

  try {
    const thread = await getThreadDetail(id);

    return <LiveThreadClient initialThread={thread} />;
  } catch {
    notFound();
  }
}
