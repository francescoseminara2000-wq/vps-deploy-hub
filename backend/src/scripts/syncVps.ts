import { autoSyncEntireVps } from '../services/autoSyncService';

async function main() {
  console.log('=== Auto-Intercettazione Configurazioni VPS ===');
  const result = await autoSyncEntireVps();
  console.log(`Progetti creati:    ${result.projectsCreated}`);
  console.log(`Progetti aggiornati:${result.projectsUpdated}`);
  console.log(`Domini collegati:   ${result.domainsAdded}`);
  console.log(`Database importati: ${result.databasesImported}`);
  if (result.details.length > 0) {
    console.log('\nDettagli:');
    for (const line of result.details) {
      console.log(' ', line);
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Errore auto-sync:', err);
  process.exit(1);
});
