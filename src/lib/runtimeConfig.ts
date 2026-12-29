export const ACTIVE_SHOOT_COOKIE = "active_shoot";
export const GATE_CODE_COOKIE = "x-gate-code";

export const getSiteGateCode = () => process.env.SITE_GATE_CODE?.trim() || null;
