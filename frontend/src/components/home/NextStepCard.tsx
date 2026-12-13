"use client";

import { useRouter } from "next/navigation";
import { Button, Card, CardBody } from "@/design";
import type { NextStepId } from "./nextStep";

type T = (key: string, values?: Record<string, string | number>) => string;

/** The single guided action. The only primary button on the home screen. */
export function NextStepCard({
  step,
  t,
  onAddCamera,
  onDemo,
}: {
  step: NextStepId;
  t: T;
  onAddCamera: () => void;
  onDemo: () => void;
}) {
  const router = useRouter();
  const copy = {
    camera: { title: t("home.next_camera_title"), body: t("home.next_camera_body") },
    rule: { title: t("home.next_rule_title"), body: t("home.next_rule_body") },
    ai: { title: t("home.next_ai_title"), body: t("home.next_ai_body") },
  }[step];

  return (
    <Card className="border-accent/30" data-testid="next-step">
      <CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-caption font-medium uppercase tracking-wider text-accent-text">{t("home.next_label")}</p>
          <h2 className="mt-0.5 text-base font-semibold">{copy.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{copy.body}</p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          {step === "camera" && (
            <>
              <Button variant="outline" onClick={onDemo}>{t("home.next_demo_action")}</Button>
              <Button variant="primary" onClick={onAddCamera}>{t("home.next_camera_action")}</Button>
            </>
          )}
          {step === "rule" && (
            <Button variant="primary" onClick={() => router.push("/rules/new")}>{t("home.next_rule_action")}</Button>
          )}
          {step === "ai" && (
            <Button variant="primary" onClick={() => router.push("/settings")}>{t("home.next_ai_action")}</Button>
          )}
        </div>
      </CardBody>
    </Card>
  );
}
