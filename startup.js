function plan(p, system) {
  if (!system || !p || p.startupInit) return { flip: false, patch: null };
  return { flip: true, patch: { autoStart: true, startupInit: true } };
}

module.exports = { plan };
