import { notFound } from "next/navigation";

import { ProjectThreadsClient } from "../../../components/project-threads-client";
import { listProjects, listThreads } from "../../../lib/api";

type ProjectPageProps = {
  params: Promise<{ id: string }>;
};

export default async function ProjectPage({ params }: ProjectPageProps) {
  const { id } = await params;
  const [projects, threadList] = await Promise.all([
    listProjects(),
    listThreads(id)
  ]);

  const project = projects.find((entry) => entry.id === id);
  if (!project) {
    notFound();
  }

  return (
    <ProjectThreadsClient
      project={project}
      initialThreads={threadList.threads}
      initialConnection={threadList.connection}
    />
  );
}
