import type { Request, Response, NextFunction } from "express";

export function authMiddleware(authToken: string | null) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!authToken) {
      next();
      return;
    }
    // Health always open
    if (req.path === "/healthz" || req.path === "/readyz") {
      next();
      return;
    }
    const header = req.header("authorization") || "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7) : null;
    const queryToken = typeof req.query.token === "string" ? req.query.token : null;
    const provided = bearer || req.header("x-api-token") || queryToken;
    if (provided !== authToken) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
}
