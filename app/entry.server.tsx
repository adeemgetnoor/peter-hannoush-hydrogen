import {ServerRouter, type EntryContext} from 'react-router';
import {renderToReadableStream} from 'react-dom/server';

export default async function handleRequest(
  request: Request,
  status: number,
  headers: Headers,
  reactRouterContext: EntryContext,
) {
  const body = await renderToReadableStream(
    <ServerRouter context={reactRouterContext} url={request.url} />,
  );
  headers.set('Content-Type', 'text/html');
  return new Response(body, {headers, status});
}
