import { Router } from "express";
import type { AuditAction } from "../../shared/contract";
import { tx } from "../db";
import { h } from "../http/context";
import { ApiError, validationFailed } from "../http/errors";
import { body, requireAdmin, requireSession } from "../http/guards";
import { parseQuery } from "../http/validate";
import {
  createPosition,
  findPosition,
  listPositions,
  parsePositionI18n,
  parsePositionName,
  toPosition,
  updatePosition,
} from "../positions/positions";
import type { Services } from "../services";
import { audit } from "./shared";

const POSITION_AUDIT = {
  created: "position.created",
  updated: "position.updated",
  archived: "position.archived",
  restored: "position.restored",
} as const satisfies Record<string, AuditAction>;

export function positionRoutes(s: Services): Router {
  const r = Router();
  const admin = [requireSession(s), requireAdmin()];

  r.get("/admin/positions", ...admin, h((req, res) => {
    const q = parseQuery(req.query as Record<string, unknown>, ["includeArchived"]);
    if (q.includeArchived !== undefined && q.includeArchived !== "0" && q.includeArchived !== "1") {
      throw validationFailed("includeArchived");
    }
    const includeArchived = q.includeArchived !== "0";
    res.json({ positions: listPositions(s.db, includeArchived).map(toPosition) });
  }));

  r.post("/admin/positions", ...admin, h((req, res) => {
    const raw = body<Record<string, unknown>>(req, res, {
      name: { type: "json" },
      nameI18n: { type: "json", optional: true },
      allowChargingFuel: { type: "json", optional: true },
    });
    const name = parsePositionName(raw.name);
    const nameI18n = parsePositionI18n(raw.nameI18n);
    if (raw.allowChargingFuel !== undefined && typeof raw.allowChargingFuel !== "boolean") {
      throw validationFailed("allowChargingFuel");
    }
    const allowChargingFuel = (raw.allowChargingFuel as boolean | undefined) ?? false;
    const created = tx(s.db, () => {
      const row = createPosition(s.db, s.now(), { name, nameI18n, allowChargingFuel });
      const pos = toPosition(row);
      audit(s, res, {
        action: POSITION_AUDIT.created,
        targetKind: "position",
        targetId: row.id,
        after: pos as unknown as Record<string, unknown>,
      });
      return pos;
    });
    res.status(201).json({ position: created });
  }));

  r.patch("/admin/positions/:id", ...admin, h((req, res) => {
    const raw = body<Record<string, unknown>>(req, res, {
      name: { type: "json", optional: true },
      nameI18n: { type: "json", optional: true },
      allowChargingFuel: { type: "json", optional: true },
      archived: { type: "json", optional: true },
    });
    if (
      raw.name === undefined &&
      raw.nameI18n === undefined &&
      raw.allowChargingFuel === undefined &&
      raw.archived === undefined
    ) {
      throw validationFailed("body");
    }
    const name = raw.name !== undefined ? parsePositionName(raw.name) : undefined;
    const nameI18n = parsePositionI18n(raw.nameI18n);
    if (raw.allowChargingFuel !== undefined && typeof raw.allowChargingFuel !== "boolean") {
      throw validationFailed("allowChargingFuel");
    }
    if (raw.archived !== undefined && typeof raw.archived !== "boolean") {
      throw validationFailed("archived");
    }
    const allowChargingFuel = raw.allowChargingFuel as boolean | undefined;
    const archived = raw.archived as boolean | undefined;

    const updated = tx(s.db, () => {
      const row = findPosition(s.db, String(req.params.id));
      if (!row) throw new ApiError("not_found");
      const before = toPosition(row);
      const next = updatePosition(s.db, s.now(), row, { name, nameI18n, allowChargingFuel, archived });
      const after = toPosition(next);
      const archiveChanged = archived !== undefined && (row.archived_at !== null) !== archived;
      const action = archiveChanged
        ? archived
          ? POSITION_AUDIT.archived
          : POSITION_AUDIT.restored
        : POSITION_AUDIT.updated;
      audit(s, res, {
        action,
        targetKind: "position",
        targetId: row.id,
        before: before as unknown as Record<string, unknown>,
        after: after as unknown as Record<string, unknown>,
      });
      return after;
    });
    res.json({ position: updated });
  }));

  return r;
}
