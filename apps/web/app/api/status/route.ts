import { NextResponse } from 'next/server';
import { cliAuth } from '@/lib/claude-cli';
import { imageProviders } from '@/lib/images';
import { textBackendModel } from '@/lib/local-text';
import { accessAllowed, accessCodeRequired, aiBackend, MODEL } from '@/lib/server-config';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const backend = aiBackend();
  const auth = backend === 'claude-cli' ? await cliAuth() : null;
  const local = backend === 'local' ? textBackendModel() : null;
  return NextResponse.json({
    ai: backend === 'api' || backend === 'local' || Boolean(auth?.loggedIn),
    backend,
    plan: auth?.plan ?? null,
    cliSignedOut: backend === 'claude-cli' && !auth?.loggedIn,
    model: local?.id ?? MODEL,
    modelName: local?.name,
    images: imageProviders(),
    locked: accessCodeRequired() && !accessAllowed(req),
  });
}
