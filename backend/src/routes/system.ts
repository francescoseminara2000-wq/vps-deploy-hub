import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  cleanupOldReleases,
  getSystemOverview,
  getWwwStorageUsage,
} from '../services/systemMonitorService';

const router = Router();
router.use(requireAuth);

router.get('/overview', async (_req, res) => {
  try {
    const overview = await getSystemOverview();
    res.json(overview);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore lettura risorse: ${msg}` });
  }
});

router.get('/storage', async (_req, res) => {
  try {
    const folders = await getWwwStorageUsage();
    res.json({ folders });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore calcolo spazio: ${msg}` });
  }
});

router.post('/cleanup', async (req, res) => {
  const keepCount = Math.max(1, Math.min(20, Number(req.body?.keepCount || 3)));
  try {
    const result = await cleanupOldReleases(keepCount);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: `Errore pulizia release: ${msg}` });
  }
});

export default router;
