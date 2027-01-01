import { Router, type Request, type Response } from 'express';

/**
 * Online / QR Table Ordering & Delivery Aggregator Webhook Router (Stub Integration).
 *
 * Ready for GrabFood, FoodPanda, or custom online storefront webhooks.
 * In production, verify platform HMAC signatures using environment secrets
 * before forwarding verified orders to your Firestore ingestion pipeline.
 */
export function createOnlineOrdersRouter(): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'online-orders-webhook',
      supportedSources: ['qr', 'grabfood', 'foodpanda', 'web'],
      signatureRequiredInProd: Boolean(process.env.ONLINE_ORDER_WEBHOOK_SECRET),
    });
  });

  router.post('/webhook', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid JSON payload.' });
      return;
    }
    const source = String(body.source ?? 'web').toLowerCase();
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      res.status(400).json({ error: 'Order payload must contain at least one item.' });
      return;
    }
    const externalOrderRef = String(
      body.externalOrderRef ?? `${source.toUpperCase()}-${Date.now().toString().slice(-6)}`,
    )
      .trim()
      .slice(0, 64);

    // Stub acknowledgement: return normalized order envelope ready for client KDS intake
    res.status(202).json({
      accepted: true,
      status: 'queued_for_kds',
      externalOrderRef,
      source,
      itemCount: items.length,
      receivedAt: new Date().toISOString(),
    });
  });

  return router;
}
