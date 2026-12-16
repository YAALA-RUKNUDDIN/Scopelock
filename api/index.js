import { createAppHandler } from '../server/server.js';

let cached = null;

function getApp() {
  if (!cached) {
    cached = createAppHandler();
  }
  return cached;
}

export default function handler(req, res) {
  return getApp().handler(req, res);
}
