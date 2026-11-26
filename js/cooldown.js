// 연타 방지: 마지막 동작 후 ms 안의 동작은 막는다 (어느 회원이든).
export function createCooldown(ms, now = () => Date.now()) {
  let last = -Infinity;
  return () => {
    const t = now();
    if (t - last < ms) return false;
    last = t;
    return true;
  };
}
