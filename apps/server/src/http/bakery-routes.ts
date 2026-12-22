// SPDX-License-Identifier: GPL-3.0-or-later
// API riêng của tiệm bánh: đơn đặt, sản xuất (lệnh / mẻ, kế hoạch), nguyên liệu & định mức, lô bánh bán sẵn,
// báo cáo. Quyền kiểm ở tầng nghiệp vụ (app/bakery/*).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AdvanceBatchInput,
  ApproveDesignInput,
  BakerySettingsInput,
  BatchQuery,
  CakeCancelInput,
  CakeDeliverInput,
  CakeOrderEditInput,
  CakeOrderInput,
  CakePaymentInput,
  CakeQuery,
  CakeRemakeInput,
  CancelBatchInput,
  CheckBatchInput,
  CreateBatchInput,
  IngredientAdjustInput,
  IngredientInInput,
  IngredientInput,
  LotInput,
  LotWasteInput,
  RangeQuery,
  RecipeInput,
} from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import { unauthorized } from '../core/errors.ts';
import * as cakes from '../app/bakery/cakes.ts';
import * as production from '../app/bakery/production.ts';
import * as stock from '../app/bakery/stock.ts';
import * as lots from '../app/bakery/lots.ts';
import * as breports from '../app/bakery/reports.ts';
import { reqLang } from './app.ts';

const actorOf = (req: FastifyRequest): Actor => {
  if (!req.actor) throw unauthorized();
  return req.actor;
};
const Id = z.object({ id: z.string().min(1).max(64) });
const Day = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const xlsx = (reply: FastifyReply, name: string, buf: Buffer) =>
  reply
    .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
    .send(buf);

export async function registerBakeryRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const P = '/api/v1';

  // ---------- cài đặt riêng
  app.get(`${P}/bakery/settings`, async (req) => {
    actorOf(req);
    return cakes.getBakerySettings(ctx);
  });
  app.put(`${P}/bakery/settings`, async (req) => cakes.saveBakerySettings(ctx, actorOf(req), BakerySettingsInput.parse(req.body)));

  // ---------- đơn đặt bánh
  app.get(`${P}/cakes`, async (req) => cakes.listCakes(ctx, actorOf(req), CakeQuery.parse(req.query)));
  app.get(`${P}/cakes/export`, async (req, reply) => {
    const q = CakeQuery.parse(req.query);
    return xlsx(reply, `don-dat-banh_${q.from ?? ''}_${q.to ?? ''}.xlsx`, await cakes.cakesXlsx(ctx, actorOf(req), q, reqLang(req)));
  });
  app.post(`${P}/cakes`, async (req) => cakes.createCake(ctx, actorOf(req), CakeOrderInput.parse(req.body)));
  app.get(`${P}/cakes/:id`, async (req) => cakes.getCake(ctx, actorOf(req), Id.parse(req.params).id));
  app.put(`${P}/cakes/:id`, async (req) => cakes.editCake(ctx, actorOf(req), Id.parse(req.params).id, CakeOrderEditInput.parse(req.body)));
  app.post(`${P}/cakes/:id/approve`, async (req) => cakes.approveDesign(ctx, actorOf(req), Id.parse(req.params).id, ApproveDesignInput.parse(req.body ?? {}).note));
  app.post(`${P}/cakes/:id/payments`, async (req) => cakes.payCake(ctx, actorOf(req), Id.parse(req.params).id, CakePaymentInput.parse(req.body)));
  app.post(`${P}/cakes/:id/dispatch`, async (req) => cakes.dispatchCake(ctx, actorOf(req), Id.parse(req.params).id));
  app.post(`${P}/cakes/:id/deliver`, async (req) => cakes.deliverCake(ctx, actorOf(req), Id.parse(req.params).id, CakeDeliverInput.parse(req.body)));
  app.post(`${P}/cakes/:id/cancel`, async (req) => cakes.cancelCake(ctx, actorOf(req), Id.parse(req.params).id, CakeCancelInput.parse(req.body)));
  app.post(`${P}/cakes/:id/remake`, async (req) => cakes.remakeCake(ctx, actorOf(req), Id.parse(req.params).id, CakeRemakeInput.parse(req.body)));

  // ---------- ảnh mẫu
  app.post(`${P}/images`, async (req) => cakes.uploadImage(ctx, actorOf(req), z.object({ dataUrl: z.string().max(5_000_000) }).parse(req.body).dataUrl));
  app.get(`${P}/images/:id`, async (req, reply) => {
    const img = cakes.getImage(ctx, actorOf(req), Id.parse(req.params).id);
    return reply.header('Content-Type', img.mime).header('Cache-Control', 'private, max-age=86400').send(img.data);
  });

  // ---------- sản xuất
  app.get(`${P}/production/batches`, async (req) => production.listBatches(ctx, actorOf(req), BatchQuery.parse(req.query)));
  app.post(`${P}/production/batches`, async (req) => production.createStockBatch(ctx, actorOf(req), CreateBatchInput.parse(req.body)));
  app.get(`${P}/production/batches/:id`, async (req) => production.getBatch(ctx, actorOf(req), Id.parse(req.params).id));
  app.post(`${P}/production/batches/:id/advance`, async (req) => production.advanceBatch(ctx, actorOf(req), Id.parse(req.params).id, AdvanceBatchInput.parse(req.body)));
  app.post(`${P}/production/batches/:id/check`, async (req) => production.checkBatch(ctx, actorOf(req), Id.parse(req.params).id, CheckBatchInput.parse(req.body)));
  app.post(`${P}/production/batches/:id/cancel`, async (req) => production.cancelBatch(ctx, actorOf(req), Id.parse(req.params).id, CancelBatchInput.parse(req.body).reason));
  app.get(`${P}/production/plan`, async (req) => production.plan(ctx, actorOf(req), Day.parse(req.query).day));

  // ---------- nguyên liệu & định mức
  app.get(`${P}/ingredients`, async (req) => stock.listIngredients(ctx, actorOf(req)));
  app.post(`${P}/ingredients`, async (req) => stock.saveIngredient(ctx, actorOf(req), null, IngredientInput.parse(req.body)));
  app.put(`${P}/ingredients/:id`, async (req) => stock.saveIngredient(ctx, actorOf(req), Id.parse(req.params).id, IngredientInput.parse(req.body)));
  app.post(`${P}/ingredients/:id/in`, async (req) => stock.stockIn(ctx, actorOf(req), Id.parse(req.params).id, IngredientInInput.parse(req.body)));
  app.post(`${P}/ingredients/:id/adjust`, async (req) => stock.adjustStock(ctx, actorOf(req), Id.parse(req.params).id, IngredientAdjustInput.parse(req.body)));
  app.get(`${P}/ingredient-moves`, async (req) => {
    const q = z.object({ ingredientId: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(2000).optional() }).parse(req.query);
    return stock.listMoves(ctx, actorOf(req), q);
  });
  app.get(`${P}/recipes`, async (req) => stock.listRecipes(ctx, actorOf(req)));
  app.get(`${P}/recipes/one`, async (req) => {
    const q = z.object({ itemId: z.string().min(1).max(64), variantId: z.string().max(64).optional() }).parse(req.query);
    return stock.getRecipe(ctx, actorOf(req), q.itemId, q.variantId || null);
  });
  app.put(`${P}/recipes`, async (req) => stock.saveRecipe(ctx, actorOf(req), RecipeInput.parse(req.body)));

  // ---------- bánh bán sẵn theo lô
  app.get(`${P}/lots`, async (req) => lots.listLots(ctx, actorOf(req), z.object({ all: z.coerce.boolean().optional() }).parse(req.query)));
  app.post(`${P}/lots`, async (req) => lots.createLot(ctx, actorOf(req), LotInput.parse(req.body)));
  app.post(`${P}/lots/:id/waste`, async (req) => lots.wasteLot(ctx, actorOf(req), Id.parse(req.params).id, LotWasteInput.parse(req.body)));
  app.get(`${P}/lots/end-of-day`, async (req) => lots.endOfDay(ctx, actorOf(req), Day.parse(req.query).day));

  // ---------- báo cáo
  app.get(`${P}/bakery/today`, async (req) => breports.bakeryToday(ctx, actorOf(req)));
  app.get(`${P}/bakery/report`, async (req) => {
    const r = RangeQuery.parse(req.query);
    return breports.bakeryReport(ctx, actorOf(req), r.from, r.to);
  });
  app.get(`${P}/bakery/report/export`, async (req, reply) => {
    const r = RangeQuery.parse(req.query);
    return xlsx(reply, `bao-cao-tiem-banh_${r.from}_${r.to}.xlsx`, await breports.bakeryReportXlsx(ctx, actorOf(req), r.from, r.to, reqLang(req)));
  });
}
