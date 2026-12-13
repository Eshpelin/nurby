import { notFound } from "next/navigation";
import { Showcase } from "./Showcase";

/**
 * Living style guide for the design library: every token and component in
 * both themes. Development only - production builds return 404 so it never
 * ships as a reachable page.
 */
export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Showcase />;
}
