import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  conversionReport,
  createConversionAction,
  listConversionActions,
  updateConversionAction,
} from "@/lib/conversion-tracking.server";

const uuid = z.string().uuid();
const category = z.enum(["purchase", "sign_up", "lead", "contact", "other"]);
const counting = z.enum(["one", "every"]);
const value = z.number().min(0).max(100_000_000).nullable();

export const fetchConversionActions = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => z.object({ organizationId: uuid }).parse(data))
  .handler(({ data, context }) => listConversionActions(context, data.organizationId));

export const fetchConversionReport = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({ organizationId: uuid, days: z.number().int().min(1).max(90).default(30) })
      .parse(data),
  )
  .handler(({ data, context }) => conversionReport(context, data.organizationId, data.days));

export const addConversionAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        organizationId: uuid,
        name: z.string().trim().min(2).max(80),
        category,
        defaultValue: value.optional(),
        counting: counting.optional(),
        windowDays: z.number().int().min(1).max(90).optional(),
      })
      .parse(data),
  )
  .handler(({ data, context }) =>
    createConversionAction(context, data as Parameters<typeof createConversionAction>[1]),
  );

export const saveConversionAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) =>
    z
      .object({
        actionId: uuid,
        name: z.string().trim().min(2).max(80).optional(),
        defaultValue: value.optional(),
        counting: counting.optional(),
        windowDays: z.number().int().min(1).max(90).optional(),
        status: z.enum(["active", "paused"]).optional(),
      })
      .parse(data),
  )
  .handler(({ data, context }) =>
    updateConversionAction(context, data as Parameters<typeof updateConversionAction>[1]),
  );
