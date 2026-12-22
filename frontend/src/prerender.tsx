import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router";
import { Site } from "./App";

/** The page as HTML, for the first paint and for search engines. Used by prerender.mjs. */
export const render = (path: string) => renderToString(<StaticRouter location={path}><Site /></StaticRouter>);
