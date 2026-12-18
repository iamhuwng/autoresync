import { UploadGrantReplayLedger } from './src/upload-worker/upload-grant-replay-ledger.js';
import { createFirebaseVerifier } from './src/upload-worker/firebase-verification.js';
import {
  corsResponseHeaders,
  handleCorsPreflight,
  isApprovedLocalAppOrigin,
  isApprovedProductionAppOrigin,
  rejectDisallowedActualOrigin,
} from './src/upload-worker/cors-policy.js';
import {
  generateNonce,
  PathAuthorityError,
} from './src/upload-worker/path-authority.js';
import {
  GrantAuthorityError,
  enforceRateLimit,
} from './src/upload-worker/grant-authority.js';
import {
  handleAuthorizeUpload,
  handleGrantMove,
  handleGrantUpload,
  handlePromoteDraftImage,
} from './src/upload-worker/request-handlers.js';
import { handleListeningUploadSessionGrant } from './src/upload-worker/listening-upload-session-grant.ts';
import { createListeningAuthoringWorkerHandlers } from './src/upload-worker/listening-authoring.ts';
import { createListeningUploadSessionHandlers } from './src/upload-worker/listening-upload-session.ts';
import { createListeningDeliveryWorkerHandlers, readListeningDatabaseValue } from './src/upload-worker/listening-delivery.ts';
import { createListeningSubmitWorkerHandlers } from './src/upload-worker/listening-submit.ts';
import { createListeningV2SubmitWorkerHandlers } from './src/upload-worker/listening-v2-submit.ts';
import { createListeningV2PublishWorkerHandler } from './src/upload-worker/listening-v2-publish.ts';
import {
  createListeningV2ArchiveWorkerHandler,
  createListeningV2RestoreWorkerHandler,
} from './src/upload-worker/listening-v2-archive.ts';
import { createListeningV2UpgradePartRefWorkerHandler } from './src/upload-worker/listening-v2-upgrade-ref.ts';
import { createListeningV2ClonePartWorkerHandler } from './src/upload-worker/listening-v2-clone.ts';
import {
  createListeningV2ImportWorkerHandler,
  createListeningV2PdfOcrWorkerHandler,
  LISTENING_V2_IMPORT_RATE_LIMIT_GROUP,
  LISTENING_V2_PDF_OCR_RATE_LIMIT_GROUP,
} from './src/upload-worker/listening-v2-import.ts';
import { deliverListeningV2 } from './src/upload-worker/listening-v2-delivery.ts';
import { startListeningV2CourseAttempt } from './src/upload-worker/listening-v2-course-start.ts';
import { createBookRouter } from './src/upload-worker/book-router.ts';
import { createProductionBookAssemblyRouteOptions } from './src/upload-worker/book-assembly/production-composition.ts';
import { createStudentAuthWorkerHandlers } from './src/upload-worker/student-auth/worker.ts';
import { createTeacherInviteWorkerHandlers } from './src/upload-worker/teacher-invite/worker.ts';
import { handleExternalAudioRoute, resolveExternalAudioRoute } from './src/upload-worker/external-audio/route.ts';
import { externalAudioDraftsEnabled, externalAudioThcsEnabled } from './src/upload-worker/external-audio/draft-assets.ts';
import { handleExternalAudioContent } from './src/upload-worker/external-audio/proxy.ts';
import {
  createHomeworkIntegrityWorkerHandlers,
  handleHomeworkAttemptStart,
  handleHomeworkAttemptReset,
  handleHomeworkIntegrityBatch,
  handleStudentIntegrityPurge,
} from './src/upload-worker/homework-integrity/worker.ts';
import { verifyIntegrityAttemptToken } from './src/upload-worker/homework-integrity/index.ts';
import { createReadingV2HomeworkHandlers } from './src/upload-worker/homework-integrity/readingV2.ts';
import { createWritingHomeworkHandlers } from './src/upload-worker/homework-integrity/writing.ts';
import { createThcsStudentHandlers } from './src/upload-worker/thcs-student/handler.ts';

/**
 * R2 Upload Worker with Smart Cleanup Support
 *
 * Features:
 * - Upload files to R2 bucket
 * - Move files from temp/ to permanent storage
 * - Proper CORS handling
 */

const jsonResponse = (body, init = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });

const textResponse = (body, init = {}) =>
  new Response(body, { ...init, headers: { ...init.headers } });

const withHeaders = (init, headers) => ({
  ...init,
  headers: { ...headers, ...init.headers },
});

const authenticate = async (request, env, firebaseVerifier, responseHeaders = {}) => {
  const authResult = await firebaseVerifier.verifyAuthorizationHeader(
    request.headers.get('Authorization'),
    env,
  );

  if (!authResult.valid) {
    return {
      response: jsonResponse(
        { error: 'Unauthorized' },
        { status: 401, headers: responseHeaders },
      ),
    };
  }

  return { uid: authResult.uid };
};

export function createUploadWorker({
  firebaseVerifier = createFirebaseVerifier(),
  nonceGenerator = generateNonce,
  now = () => Date.now(),
  fetchImpl = globalThis.fetch,
  listeningAuthoringHandlers = createListeningAuthoringWorkerHandlers(),
  listeningUploadSessionHandlers = createListeningUploadSessionHandlers(),
  listeningDeliveryHandlers = createListeningDeliveryWorkerHandlers(),
  listeningSubmitHandlers = createListeningSubmitWorkerHandlers(),
  listeningV2SubmitHandlers = createListeningV2SubmitWorkerHandlers(),
  publishListeningV2 = createListeningV2PublishWorkerHandler(),
  archiveListeningV2 = createListeningV2ArchiveWorkerHandler(),
  restoreListeningV2 = createListeningV2RestoreWorkerHandler(),
  upgradeListeningV2PartRef = createListeningV2UpgradePartRefWorkerHandler(),
  cloneListeningV2Part = createListeningV2ClonePartWorkerHandler(),
  importListeningV2 = createListeningV2ImportWorkerHandler(),
  importOcrListeningV2 = createListeningV2PdfOcrWorkerHandler(),
  homeworkIntegrityHandlers = createHomeworkIntegrityWorkerHandlers(),
  readingV2HomeworkHandlers = createReadingV2HomeworkHandlers(),
  writingHomeworkHandlers = createWritingHomeworkHandlers(),
  thcsStudentHandlers = createThcsStudentHandlers(),
  bookRouter,
  bookRouteHandlers,
  studentAuthHandlers,
  teacherInviteHandlers,
} = {}) {
  const canonicalBookRouter = bookRouter ?? createBookRouter({
    firebaseVerifier,
    routeHandlers: bookRouteHandlers ?? createProductionBookAssemblyRouteOptions(),
  });
  const canonicalStudentAuthHandlers = studentAuthHandlers ?? createStudentAuthWorkerHandlers({
    firebaseVerifier,
    now,
  });
  const canonicalTeacherInviteHandlers = teacherInviteHandlers ?? createTeacherInviteWorkerHandlers({
    firebaseVerifier,
    fetchImpl,
    now,
  });
  return {
    async fetch(request, env, ctx) {
      const url = new URL(request.url);
      if (env.EXTERNAL_AUDIO_PROXY_ORIGIN) {
        let proxyHost = null;
        try {
          proxyHost = new URL(env.EXTERNAL_AUDIO_PROXY_ORIGIN).hostname;
        } catch {
          proxyHost = null;
        }
        if (proxyHost && url.hostname === proxyHost && url.pathname !== '/external-audio/content') {
          return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        }
      }

      if (url.pathname.startsWith('/auth/student/')) {
        return canonicalStudentAuthHandlers.fetch(request, env);
      }

      if (url.pathname === '/auth/teacher-invite/redeem') {
        return canonicalTeacherInviteHandlers.fetch(request, env);
      }

      const bookResponse = await canonicalBookRouter.fetch(request, env, ctx);
      if (bookResponse) return bookResponse;

      let externalAudio;
      if (url.pathname === '/external-audio/content') {
        const origin = request.headers.get('Origin');
        const originAllowed = env.EXTERNAL_AUDIO_ENVIRONMENT === 'production' && env.FIREBASE_PROJECT_ID === 'temp-a1437'
          ? isApprovedProductionAppOrigin(origin)
          : env.EXTERNAL_AUDIO_ENVIRONMENT === 'qualification' && env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021'
            ? (origin === 'https://luyentap-pdf-qa-20261021.web.app' || isApprovedLocalAppOrigin(origin, env))
            : isApprovedLocalAppOrigin(origin, env);
        if (origin && !originAllowed) {
          return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
        }
        const contentCors = origin ? {
          Vary: 'Origin',
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
          'Access-Control-Allow-Headers': 'Range',
          'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, Content-Type, X-External-Audio-Cache',
        } : { Vary: 'Origin' };
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: 204, headers: contentCors });
        }
        const response = await handleExternalAudioContent({ request, env, ctx, now }, fetchImpl);
        const headers = new Headers(response.headers);
        Object.entries(contentCors).forEach(([key, value]) => headers.set(key, value));
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      }

      if (url.pathname.startsWith('/external-audio/')) {
        externalAudio = resolveExternalAudioRoute(url.pathname);
        if (!externalAudio || env.EXTERNAL_AUDIO_ROUTES_ENABLED !== 'enabled'
          || (externalAudio.draftOnly && !externalAudioDraftsEnabled(env, request))
          || (externalAudio.thcsOnly && !externalAudioThcsEnabled(env, request))) {
          return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
        }
        const origin = request.headers.get('Origin');
        const originAllowed = env.EXTERNAL_AUDIO_ENVIRONMENT === 'production' && env.FIREBASE_PROJECT_ID === 'temp-a1437'
          ? isApprovedProductionAppOrigin(origin)
          : env.EXTERNAL_AUDIO_ENVIRONMENT === 'qualification' && env.FIREBASE_PROJECT_ID === 'luyentap-pdf-qa-20261021'
            ? (origin === 'https://luyentap-pdf-qa-20261021.web.app' || isApprovedLocalAppOrigin(origin, env))
            : isApprovedLocalAppOrigin(origin, env);
        if (origin && !originAllowed) {
          return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
        }
        const method = request.method === 'OPTIONS' ? request.headers.get('Access-Control-Request-Method') : request.method;
        if (method?.toUpperCase() !== 'POST') {
          return new Response(null, { status: 405, headers: { ...corsResponseHeaders(request, env), Allow: 'OPTIONS, POST' } });
        }
      }

      if (request.method === 'OPTIONS') {
        const preflight = handleCorsPreflight(request, env);
        if (externalAudio && preflight.ok) preflight.headers.set('Access-Control-Allow-Methods', 'OPTIONS, POST');
        return preflight;
      }

      const corsRejection = rejectDisallowedActualOrigin(request, env);
      if (corsRejection) return corsRejection;

      const corsHeaders = corsResponseHeaders(request, env);
      if (externalAudio && corsHeaders['Access-Control-Allow-Methods']) {
        corsHeaders['Access-Control-Allow-Methods'] = 'OPTIONS, POST';
      }
      const json = (body, init = {}) => jsonResponse(body, withHeaders(init, corsHeaders));
      const text = (body, init = {}) => textResponse(body, withHeaders(init, corsHeaders));
      const respond = ({ body, init = {} }) => json(body, init);

      try {
        const isListeningRequest = url.pathname.startsWith('/listening-') ||
          ['/createListeningUploadSession', '/issueListeningUploadAsset', '/probeListeningUploadAsset'].includes(url.pathname) ||
          (url.pathname === '/upload' && url.searchParams.has('assetGrant'));
        if (isListeningRequest) {
          if (!env.LISTENING_AUDIO_BUCKET) {
            return json({ error: 'listening_private_storage_unavailable' }, { status: 503 });
          }
          env = { ...env, R2_BUCKET: env.LISTENING_AUDIO_BUCKET };
        }

        if (
          (request.method === 'GET' || request.method === 'HEAD') &&
          url.pathname === '/listening-delivery/content'
        ) {
          const response = await listeningDeliveryHandlers.content({
            request,
            env,
            now,
          });
          const headers = new Headers(response.headers);
          Object.entries(corsHeaders).forEach(([key, value]) => headers.set(key, value));
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
          });
        }

        // Keepalive/text beacon batches cannot carry a Firebase bearer token. They
        // are accepted only with a short-lived HKDF-bound attempt token issued by
        // the start authority. The repository still re-reads the attempt owner.
        if (
          request.method === 'POST'
          && url.pathname === '/api/homework/integrity/batch'
          && !request.headers.get('Authorization')
          && request.headers.get('Content-Type')?.toLowerCase().startsWith('text/plain')
        ) {
          try {
            const raw = await request.text();
            if (new TextEncoder().encode(raw).byteLength > 64 * 1024) {
              return json({ error: 'body_too_large' }, { status: 413 });
            }
            const body = JSON.parse(raw);
            const token = typeof body?.attemptToken === 'string'
              ? body.attemptToken
              : request.headers.get('X-Attempt-Token');
            const claims = env.LISTENING_DELIVERY_SECRET && token
              ? await verifyIntegrityAttemptToken(env.LISTENING_DELIVERY_SECRET, token, now())
              : null;
            if (!claims || !body || typeof body.attemptId !== 'string' || body.attemptId !== claims.attemptId) {
              return json({ error: 'Unauthorized' }, { status: 401 });
            }
            await enforceRateLimit({ env, uid: claims.uid, request, group: 'homework-integrity:batch' });
            const payload = { ...body };
            delete payload.attemptToken;
            const result = await handleHomeworkIntegrityBatch({
              request: new Request(request.url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              }),
              env,
              uid: claims.uid,
              now: now(),
              handlers: homeworkIntegrityHandlers,
            });
            return json(result.body, result.init);
          } catch {
            return json({ error: 'invalid_batch' }, { status: 400 });
          }
        }

        const auth = await authenticate(request, env, firebaseVerifier, corsHeaders);
        if (auth.response) return auth.response;
        const { uid } = auth;
        const listeningImportGroup =
          url.pathname === '/api/listening-v2/import-extract'
            ? LISTENING_V2_IMPORT_RATE_LIMIT_GROUP
            : url.pathname === '/api/listening-v2/import-ocr'
              ? LISTENING_V2_PDF_OCR_RATE_LIMIT_GROUP
              : undefined;
        const playbackGroup = ['/listening-delivery/solo', '/listening-delivery/result-review', '/listening-delivery/course-open'].includes(url.pathname)
          && externalAudioDraftsEnabled(env, request)
          ? 'external-audio:playback' : undefined;
        const homeworkGroup = url.pathname === '/api/homework/attempts/start'
          ? 'homework-integrity:start'
          : url.pathname === '/api/homework/integrity/batch'
            ? 'homework-integrity:batch'
            : url.pathname === '/api/homework/reading-v2/submit'
              ? 'homework-integrity:reading-v2-submit'
              : url.pathname === '/api/homework/writing/submit'
                ? 'homework-integrity:submit'
                : url.pathname === '/api/thcs/student/read'
                  ? 'thcs:student-read'
                  : url.pathname === '/api/thcs/student/submit'
                    ? 'thcs:student-submit'
                    : undefined;
        await enforceRateLimit({ env, uid, request, group: externalAudio?.limiterGroup ?? listeningImportGroup ?? playbackGroup ?? homeworkGroup });

        if (request.method === 'POST' && url.pathname === '/api/thcs/student/read') {
          const response = await thcsStudentHandlers.read(request, env, uid, now());
          const headers = new Headers(response.headers);
          Object.entries(corsHeaders).forEach(([k, v]) => headers.set(k, v));
          return new Response(response.body, { status: response.status, headers });
        }
        if (request.method === 'POST' && url.pathname === '/api/thcs/student/submit') {
          const response = await thcsStudentHandlers.submit(request, env, uid, now());
          const headers = new Headers(response.headers);
          Object.entries(corsHeaders).forEach(([k, v]) => headers.set(k, v));
          return new Response(response.body, { status: response.status, headers });
        }
        if (request.method === 'POST' && url.pathname === '/api/homework/reading-v2/submit') {
          const result = await readingV2HomeworkHandlers.submit({ request, env, uid, now: now() });
          return json(result.body, result.init);
        }
        if (request.method === 'POST' && url.pathname === '/api/homework/writing/submit') {
          const result = await writingHomeworkHandlers.submit({ request, env, uid, now: now() });
          return json(result.body, result.init);
        }
        if (request.method === 'POST' && url.pathname === '/api/homework/attempts/start') {
          const result = await handleHomeworkAttemptStart({ request, env, uid, now: now(), handlers: homeworkIntegrityHandlers });
          return json(result.body, result.init);
        }
        if (request.method === 'POST' && url.pathname === '/api/homework/attempts/reset') {
          const result = await handleHomeworkAttemptReset({ request, env, uid, now: now(), handlers: homeworkIntegrityHandlers });
          return json(result.body, result.init);
        }
        if (request.method === 'POST' && url.pathname === '/api/homework/integrity/batch') {
          const result = await handleHomeworkIntegrityBatch({ request, env, uid, now: now(), handlers: homeworkIntegrityHandlers });
          return json(result.body, result.init);
        }
        if (request.method === 'POST' && url.pathname === '/api/account/purge-student-integrity') {
          const result = await handleStudentIntegrityPurge({ request, env, uid, now: now(), handlers: homeworkIntegrityHandlers });
          return json(result.body, result.init);
        }

        if (externalAudio) {
          return respond(await handleExternalAudioRoute({
            request, env, uid, action: externalAudio.action, now,
            readAppValue: (path) => readListeningDatabaseValue(env, path),
          }));
        }

        if (url.pathname === '/thcs/gemma') {
          return json({ error: 'not_found' }, { status: 404 });
        }

        if (url.pathname === '/move' && request.method === 'POST') {
          return respond(await handleGrantMove({
            request,
            env,
            uid,
            now,
          }));
        }

        if (url.pathname === '/thcs/draft-images/promote' && request.method === 'POST') {
          return respond(await handlePromoteDraftImage({ request, env, uid }));
        }

        if (
          request.method === 'POST' &&
          (url.pathname === '/' || url.pathname === '/upload/authorize')
        ) {
          return respond(await handleAuthorizeUpload({
            request,
            env,
            url,
            uid,
            nonceGenerator,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/createListeningUploadSession') {
          return respond(await listeningUploadSessionHandlers.createSession({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/issueListeningUploadAsset') {
          return respond(await listeningUploadSessionHandlers.issueAsset({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/probeListeningUploadAsset') {
          return respond(await listeningUploadSessionHandlers.probeAsset({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/listening-authoring/save-draft') {
          return respond(await listeningAuthoringHandlers.saveDraft({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/listening-authoring/publish') {
          return respond(await listeningAuthoringHandlers.publish({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/listening-authoring/lifecycle') {
          return respond(await listeningAuthoringHandlers.lifecycle({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/listening-delivery/result-review') {
          return respond(await listeningDeliveryHandlers.resultReview({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/listening-delivery/homework-document') {
          return respond(await listeningDeliveryHandlers.homeworkDocument({ request, env, uid, now }));
        }
        if (request.method === 'POST' && url.pathname === '/listening-delivery/course-open') {
          return respond(await listeningDeliveryHandlers.courseOpen({ request, env, uid, now }));
        }
        if (request.method === 'POST' && url.pathname === '/listening-delivery/submit') {
          return respond(await listeningSubmitHandlers.submit({ request, env, uid, now }));
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/submit') {
          return respond(await listeningV2SubmitHandlers.submit({ request, env, uid, now }));
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/publish') {
          const { payload, status } = await publishListeningV2({ request, env, uid, now });
          return json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/archive') {
          const { payload, status } = await archiveListeningV2({ request, env, uid, now });
          return json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/restore') {
          const { payload, status } = await restoreListeningV2({ request, env, uid, now });
          return json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/upgrade-part-reference') {
          const { payload, status } = await upgradeListeningV2PartRef({ request, env, uid, now });
          return json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/clone-part') {
          const { payload, status } = await cloneListeningV2Part({ request, env, uid, now });
          return json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/import-extract') {
          const { payload, status } = await importListeningV2({ request, env, uid });
          return json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/import-ocr') {
          const { payload, status } = await importOcrListeningV2({ request, env, uid });
          return json(payload, { status, headers: { 'Cache-Control': 'private, no-store' } });
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/course-start') {
          return respond(await startListeningV2CourseAttempt({ request, env, uid, now }));
        }
        if (request.method === 'POST' && url.pathname === '/api/listening-v2/delivery') {
          return respond(await deliverListeningV2({ request, env, uid, now }));
        }
        if (request.method === 'POST' && url.pathname === '/listening-delivery/homework-start') {
          return respond(await listeningSubmitHandlers.homeworkStart({ request, env, uid, now }));
        }
        if (request.method === 'POST' && url.pathname === '/listening-delivery/live-pin') {
          return respond(await listeningSubmitHandlers.livePin({ request, env, uid, now }));
        }

        if (request.method === 'POST' && url.pathname === '/listening-delivery/solo') {
          return respond(await listeningDeliveryHandlers.solo({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'POST' && url.pathname === '/listening-delivery/live') {
          return respond(await listeningDeliveryHandlers.live({
            request,
            env,
            uid,
            now,
          }));
        }

        if (request.method === 'PUT' && url.pathname === '/upload') {
          if (url.searchParams.has('assetGrant')) {
            return respond(await handleListeningUploadSessionGrant({
              request,
              env,
              url,
              uid,
              now,
            }));
          }
          return respond(await handleGrantUpload({
            request,
            env,
            url,
            uid,
            now,
          }));
        }

        return text('Method not allowed', { status: 405 });
      } catch (error) {
        if (error instanceof PathAuthorityError) {
          return json({ error: error.reason }, { status: error.status });
        }
        if (error instanceof GrantAuthorityError) {
          return json({ error: error.reason }, { status: error.status });
        }
        console.error('Worker request failed');
        return json({ error: 'Internal server error' }, { status: 500 });
      }
    },
  };
}

export { UploadGrantReplayLedger };

export default createUploadWorker();
