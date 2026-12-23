// Deletes this package's dist folder so the build starts empty.
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

const dist = resolve(import.meta.dirname, '..', 'dist');

try {
  rmSync(dist, { recursive: true, force: true });
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`Could not delete ${dist}: ${reason}. Close programs that use the folder and run the build again.`);
  process.exit(1);
}
