// Materials live in public/m and are fetched by path, so one copy serves every study.
export const m = (path) => `${import.meta.env.BASE_URL}m/${path}`
