// A stand-in for the REST APIs the tools call over axios. It replaces axios's
// network adapter, so the tests need neither a server nor a setting for another
// base URL. Each test sets a route that decides the reply; every request is recorded.
import axios, { AxiosError } from "axios";

export function fakeApi() {
  /** Requests since the last setRoute. */
  const requests = [];
  let route = () => ({ status: 404, body: { error: "no route" } });

  axios.defaults.adapter = async (config) => {
    const bearer = config.headers.get("Authorization")?.replace("Bearer ", "");
    const entry = {
      method: config.method.toUpperCase(),
      url: axios.getUri(config),
      key: config.headers.get("x-api-key") ?? bearer,
      body: config.data === undefined ? undefined : JSON.parse(config.data),
    };
    // For other headers. Not enumerable, so deepEqual ignores it.
    Object.defineProperty(entry, "config", { value: config });
    requests.push(entry);
    const { status, body, headers = {} } = route(entry);
    const response = { data: body, status, statusText: "", headers, config };
    if (status >= 400) {
      throw new AxiosError(`Request failed with status code ${status}`, "ERR_BAD_RESPONSE", config, null, response);
    }
    return response;
  };

  return {
    requests,
    setRoute(fn) {
      route = fn;
      requests.length = 0;
    },
  };
}
