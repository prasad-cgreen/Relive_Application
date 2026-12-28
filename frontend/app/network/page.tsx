"use client";

import { isManager, type ManagerKind, type PartnerKind } from "@relive/shared";
import { Loader2, LogOut } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Toaster, toast } from "sonner";
import { KIND_LABEL, type Agent } from "../../components/agent-admin-dialogs";
import { barButton, Shell } from "../../components/dashboard-ui";
import { HelpButton } from "../../components/help-tickets";
import { PartnerBoard } from "../../components/partner-board";
import { api, apiErrorCode, apiMessage } from "../../lib/api";
import { partnerHome } from "../../lib/partner-home";

// A super distributor's or distributor's dashboard: the partners under them and their numbers (partner-board.tsx). They
// sign in at /merchant/login like CSPs. Who is in the network is decided by the server, from the sign-in.

const NETWORK = "/merchant/network";
const toLogin = () => window.location.replace("/merchant/login");

export default function NetworkDashboard() {
  const [me, setMe] = useState<{ name: string; kind: ManagerKind } | null>(null);
  const [agents, setAgents] = useState<Agent[] | null>(null);

  /** Signed out (or switched off) on any call: back to sign-in. Otherwise the message to show. */
  const fail = useCallback((error: unknown) => {
    if (apiErrorCode(error) === "MERCHANT_AUTH_REQUIRED") toLogin();
    return apiMessage(error);
  }, []);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ agents: Agent[] }>(NETWORK);
      setAgents(data.agents);
      return data.agents;
    } catch (error) {
      toast.error(fail(error));
      return [];
    }
  }, [fail]);

  useEffect(() => {
    api.get<{ authenticated: boolean; name?: string; kind?: PartnerKind }>("/merchant/session")
      .then(({ data: session }) => {
        if (!session.authenticated || !session.kind) return toLogin();
        if (!isManager(session.kind)) return window.location.replace(partnerHome(session.kind));
        setMe({ name: session.name ?? "", kind: session.kind });
        void load();
      })
      .catch(() => toast.error("Unable to reach Relive. Check your connection and refresh."));
  }, [load]);

  const logout = async () => {
    await api.post("/merchant/auth/logout").catch(() => undefined);
    toLogin();
  };

  if (!me || !agents) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8f7] dark:bg-[#070e0a]" aria-busy="true" aria-label="Loading">
        <Toaster position="top-center" richColors />
        <Loader2 className="size-6 animate-spin text-emerald-600" />
      </div>
    );
  }

  return (
    <Shell
      badge={KIND_LABEL[me.kind]}
      bar={(
        <>
          <HelpButton kind={me.kind} fail={fail} />
          <button type="button" onClick={() => void logout()} className={barButton}>
            <LogOut className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Sign out</span>
          </button>
        </>
      )}
    >
      <Toaster position="top-center" richColors />
      <PartnerBoard
        viewer={me.kind} base={NETWORK} agents={agents} load={load} fail={fail} title={me.name}
        intro={me.kind === "SUPER_DISTRIBUTOR" ? "Your distributors, the CSPs under them, and how they are doing." : "Your CSPs and how they are doing."}
      />
    </Shell>
  );
}
