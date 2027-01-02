import { randomBytes } from "node:crypto";

// Routes and saved links use the same 24 hexadecimal characters as Mongo ObjectIds.
export const newId = () => randomBytes(12).toString("hex");
