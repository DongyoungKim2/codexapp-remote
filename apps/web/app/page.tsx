import { HomeClient } from "../components/home-client";
import { listProjects, listThreads } from "../lib/api";

export default async function HomePage() {
  const [projects, threadList] = await Promise.all([
    listProjects(),
    listThreads()
  ]);

  return (
    <HomeClient
      projects={projects}
      threads={threadList.threads}
      connection={threadList.connection}
    />
  );
}
