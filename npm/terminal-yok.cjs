// Terminal paneli derlenmiş bir bileşen ister; bu paket program içermediği için yoktur. Ajanın komutları etkilenmez.
module.exports = { spawn() { throw new Error("Terminal paneli npm kurulumunda yok.") } }
