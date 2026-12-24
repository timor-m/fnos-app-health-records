import { defineEventHandler, setResponseStatus } from "h3";
import { createManualBackgroundBackup } from "../../services/backup-schedule.service";
import { ok } from "../../utils/api-response";
import { getRequestUser } from "../../utils/request-user";

export default defineEventHandler(async (event) => {
  const backup = await createManualBackgroundBackup(getRequestUser(event));
  setResponseStatus(event, 201);
  const { path: _path, ...safeBackup } = backup;
  return ok(safeBackup);
});
