/** Checks whether a GitHub user has starred and forked the project. */
const cache = new Map();

export async function checkGithub(user, repo, request = fetch) {
    if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(user)) return { error: 'Enter a valid GitHub username.' };
    const key = user.toLowerCase();
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    const headers = { accept: 'application/vnd.github+json', 'user-agent': 'trevix-md' };
    if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const get = async (path) => {
        const res = await request(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(8000) });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`GitHub ${res.status}`);
        return res.json();
    };
    try {
        const wanted = repo.toLowerCase();
        const fork = await get(`/repos/${user}/${repo.split('/')[1]}`);
        let starred = false;
        // Newest stars come first; five pages covers the latest 500.
        for (let page = 1; page <= 5 && !starred; page += 1) {
            const list = await get(`/users/${user}/starred?per_page=100&page=${page}`);
            if (!list) return { error: 'No GitHub user with that name.' };
            starred = list.some((r) => r.full_name.toLowerCase() === wanted);
            if (list.length < 100) break;
        }
        const value = { starred, forked: Boolean(fork?.fork && fork.parent?.full_name.toLowerCase() === wanted) };
        if (cache.size > 500) cache.clear();
        cache.set(key, { at: Date.now(), value });
        return value;
    } catch {
        return { error: 'GitHub is busy. Try again later.' };
    }
}
