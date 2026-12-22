/** A very small GitHub client. Only the calls Repofill needs. */
export function createGitHub({ token, repo, apiUrl, fetch = globalThis.fetch, sleep }) {
  async function call(method, path, body, { allow404 = false } = {}) {
    for (let attempt = 1; ; attempt++) {
      let res;
      try {
        res = await fetch(`${apiUrl}/repos/${repo}${path}`, {
          method,
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Bearer ${token}`,
            'x-github-api-version': '2022-11-28',
            'user-agent': 'repofill',
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (e) {
        if (attempt >= 4) throw e;
        await sleep(1000 * attempt);
        continue;
      }
      if (res.ok) return res.status === 204 ? null : res.json();
      if (res.status === 404 && allow404) return null;
      if ((res.status >= 500 || res.status === 429) && attempt < 4) {
        await sleep(1000 * attempt);
        continue;
      }
      const text = await res.text();
      const error = new Error(`GitHub said ${res.status} for ${method} ${path || '/'}: ${text.slice(0, 300)}`);
      error.status = res.status;
      throw error;
    }
  }
  return {
    repo: () => call('GET', ''),
    openIssues: async () => (await call('GET', '/issues?state=open&per_page=100')).filter((i) => !i.pull_request),
    createIssue: (title, body) => call('POST', '/issues', { title, body }),
    comment: (n, body) => call('POST', `/issues/${n}/comments`, { body }),
    closeIssue: (n) => call('PATCH', `/issues/${n}`, { state: 'closed', state_reason: 'completed' }),
    async canWrite(user) {
      const res = await call('GET', `/collaborators/${encodeURIComponent(user)}/permission`, undefined, { allow404: true }).catch((e) => {
        if (e.status === 403) return null;
        throw e;
      });
      return ['admin', 'maintain', 'write'].includes(res?.permission) || res?.user?.permissions?.push === true;
    },
  };
}
