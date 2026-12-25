import { defineEstelaWorkspace, ESTELA_WORKSPACE_TAG, type EstelaWorkspaceElement } from "@rivus/estela-web/embed";
import { createElement, useEffect, useRef } from "react";
import { bindAppearance } from "./appearance.ts";
import { createEstelaSource } from "./source.ts";
import type { DshClientContext } from "./types.ts";
import { observeViewHeight } from "./view-height.ts";

export const inject = ["slots", "connection", "theme", "locale", "sessions"] as const;

export function apply(ctx: DshClientContext): void {
  defineEstelaWorkspace();
  function EstelaView({ sessionId }: { readonly sessionId: string }) {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const workspaceRef = useRef<EstelaWorkspaceElement | null>(null);
    useEffect(() => {
      if (workspaceRef.current) {
        workspaceRef.current.source = createEstelaSource(ctx.connection.rpc, sessionId, ctx.sessions);
      }
    }, [sessionId]);
    useEffect(() => {
      const stopAppearance = workspaceRef.current ? bindAppearance(ctx, workspaceRef.current) : undefined;
      const stopHeight = wrapperRef.current ? observeViewHeight(wrapperRef.current) : undefined;
      return () => (stopAppearance?.(), stopHeight?.());
    }, []);
    return createElement(
      "div",
      { ref: wrapperRef, style: { width: "100%", minHeight: 0 } },
      createElement(ESTELA_WORKSPACE_TAG, { ref: workspaceRef })
    );
  }
  ctx.effect(
    () =>
      ctx.slots.inject("conversation.view", () =>
        ctx.slots.register(
          {
            name: "conversation.view",
            id: "estela",
            order: 60,
            label: "Estela",
            inject: (sessionId) => ({ sessionId })
          },
          EstelaView
        )
      ),
    "estela: conversation.view"
  );
}
