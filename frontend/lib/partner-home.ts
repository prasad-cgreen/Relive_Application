import { isManager, type PartnerKind } from "@relive/shared";

/** The dashboard a signed-in partner belongs on: CSPs and agents have their own numbers, distributors the partners under them. */
export const partnerHome = (kind: PartnerKind) => (isManager(kind) ? "/network" : "/merchant");
