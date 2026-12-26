import type { PartnerKind } from "@relive/shared";

/** The dashboard a signed-in partner belongs on: CSPs have their own numbers, distributors the partners under them. */
export const partnerHome = (kind: PartnerKind) => (kind === "MERCHANT" ? "/merchant" : "/network");
