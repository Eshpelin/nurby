import { notFound } from "next/navigation";
import { Showcase } from "@/design/showcase/Showcase";

/**
 * Living style guide for the design library: every token and component in
 * both themes. Development only - production builds return 404 so it never
 * ships as a reachable page. The showcase itself lives in design/showcase
 * and has no app dependencies, so the marketing site can reuse it.
 */
export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Showcase
      subtitle={<>Development preview. Usage rules: <code className="font-mono">src/design/README.md</code></>}
    />
  );
}
