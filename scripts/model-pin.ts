// Prints the revision and SHA-256 of each built-in embedding model file, for pinning in src/memory/embed.ts.
// Run when updating the model:  node scripts/model-pin.ts
import { LOCAL_MODEL } from '../src/memory/embed.ts';

const api = await (await fetch(`https://huggingface.co/api/models/${LOCAL_MODEL.repo}/revision/main?blobs=true`)).json() as { sha: string; siblings: { rfilename: string; lfs?: { sha256: string }; blobId: string }[] };
console.log(`rev: '${api.sha}',`);
for (const f of Object.keys(LOCAL_MODEL.files)) {
  const s = api.siblings.find((x) => x.rfilename === f);
  const body = Buffer.from(await (await fetch(`https://huggingface.co/${LOCAL_MODEL.repo}/resolve/${api.sha}/${f}`)).arrayBuffer());
  const hash = (await import('node:crypto')).createHash('sha256').update(body).digest('hex');
  console.log(`'${f}': '${hash}',  // lfs ${s?.lfs?.sha256 ?? '(not lfs)'} ${body.length} bytes`);
}
