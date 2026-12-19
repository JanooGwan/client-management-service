import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** The image build puts a .gz file next to each text file. Without one, the plain file is sent. */
export async function serveWeb(app: FastifyInstance, root: string) {
  await app.register(fastifyStatic, {
    root, preCompressed: true,
    setHeaders(reply) {
      // Vite puts a content hash in these names, so a changed file always gets a new address.
      if (reply.request.url.startsWith('/assets/')) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    }
  });
}
