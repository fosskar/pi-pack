{
  lib,
  python3,
  runCommand,
}:
let
  py = python3.withPackages (ps: [
    ps.curl-cffi
    ps.pymupdf
    ps.trafilatura
  ]);
in
runCommand "pi-fetch-extract"
  {
    meta = {
      description = "Local web/PDF content extractor using curl_cffi, trafilatura, and pymupdf";
      homepage = "https://github.com/fosskar/pi-pack";
      license = lib.licenses.mit;
      mainProgram = "pi-fetch-extract";
    };
  }
  ''
    mkdir -p "$out/bin"
    {
      printf '#!%s\n' "${py}/bin/python3"
      cat ${./extract.py}
    } > "$out/bin/pi-fetch-extract"
    chmod +x "$out/bin/pi-fetch-extract"
  ''
