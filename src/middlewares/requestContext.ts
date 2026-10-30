import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { logger } from "../lib/logger.js";

const HEADER = "x-request-id";
const VALID_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Gives every request an id (kept from the caller when it is safe) and logs one line when it finishes. */
export const requestContext: RequestHandler = (req, res, next) => {
  const incoming = req.get(HEADER);
  req.requestId = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader(HEADER, req.requestId);

  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    logger.info(
      { requestId: req.requestId, method: req.method, path: req.originalUrl, status: res.statusCode, ms: Math.round(ms) },
      "request",
    );
  });
  next();
};
