import { d1Control } from "./d1-control";

export default {
  fetch(request: Request) {
    if (new URL(request.url).pathname === "/__savia_test/d1")
      return d1Control(request);
    return new Response("Not found", { status: 404 });
  },
};
