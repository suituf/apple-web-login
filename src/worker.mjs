import { handleApiRequest } from "./login-core.mjs";

export default {
  async fetch(request, env) {
    return handleApiRequest(request, env);
  },
};
