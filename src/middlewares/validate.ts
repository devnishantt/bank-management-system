import type { RequestHandler } from "express";
import type { ZodType } from "zod";

type Part = "body" | "query" | "params";

/** Parse one part of the request with a Zod schema and store the typed result in res.locals[part]. */
export function validate(part: Part, schema: ZodType): RequestHandler {
  return (req, res, next) => {
    const result = schema.safeParse(req[part]);
    if (!result.success) {
      next(result.error);
      return;
    }
    res.locals[part] = result.data;
    next();
  };
}
