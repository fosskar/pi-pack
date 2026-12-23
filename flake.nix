{
  description = "skills, extensions, and prompts for pi coding agent";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    home-manager.url = "github:nix-community/home-manager";
    home-manager.inputs.nixpkgs.follows = "nixpkgs";
    llm-agents.url = "github:numtide/llm-agents.nix";
    nixbot.url = "github:Mic92/nixbot";
    nixbot.inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    {
      self,
      nixpkgs,
      home-manager,
      llm-agents,
      nixbot,
      ...
    }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];

      eachSystem = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});

      namesOf =
        types: path:
        builtins.attrNames (
          nixpkgs.lib.filterAttrs (
            name: fileType: builtins.elem fileType types && !nixpkgs.lib.hasPrefix "." name
          ) (builtins.readDir path)
        );

      skills = namesOf [ "directory" ] ./skills;
      prompts = namesOf [ "regular" ] ./prompts;
      themes = namesOf [ "regular" ] ./themes;
      extensions = namesOf [
        "directory"
        "regular"
      ] ./extensions;

      package =
        pkgs:
        pkgs.stdenvNoCC.mkDerivation {
          pname = "pi-pack";
          version = "0.1.0";
          src = ./.;

          installPhase = ''
            runHook preInstall
            mkdir -p $out/share/pi-pack
            cp -r README.md LICENSE assets skills prompts extensions themes $out/share/pi-pack/
            runHook postInstall
          '';

          meta = {
            description = "skills, extensions, and prompts for pi coding agent";
            license = pkgs.lib.licenses.mit;
          };
        };

      aiTellsPackage = pkgs: pkgs.callPackage ./skills/ai-tells { };
      fetchExtractPackage = pkgs: pkgs.callPackage ./extensions/fetch { };
      osmCliPackage = pkgs: pkgs.callPackage ./skills/osm { };
      paperlessCliPackage = pkgs: pkgs.callPackage ./skills/paperless { };

      homeConfiguration =
        pkgs: selectedExtensions: selectedSkills:
        home-manager.lib.homeManagerConfiguration {
          inherit pkgs;
          modules = [
            self.homeModules.default
            (
              { config, ... }:
              {
                home = {
                  username = "pi-pack-test";
                  homeDirectory = "/home/pi-pack-test";
                  stateVersion = "26.05";
                };
                programs.pi-pack = {
                  enable = true;
                  extensions = selectedExtensions;
                  skills = selectedSkills;
                };
                assertions = [
                  {
                    assertion =
                      builtins.elem "fetch" selectedExtensions
                      == builtins.elem self.packages.${pkgs.stdenv.hostPlatform.system}.pi-fetch-extract
                        config.home.packages;
                    message = "pi-fetch-extract installation must follow fetch selection";
                  }
                  {
                    assertion =
                      builtins.elem "llm-wiki" selectedExtensions == builtins.elem pkgs.git config.home.packages;
                    message = "Git installation must follow llm-wiki selection";
                  }
                  {
                    assertion =
                      builtins.elem "ai-tells" selectedSkills
                      == builtins.elem self.packages.${pkgs.stdenv.hostPlatform.system}.ai-tells config.home.packages;
                    message = "ai-tells installation must follow ai-tells skill selection";
                  }
                  {
                    assertion =
                      builtins.elem "osm" selectedSkills
                      == builtins.elem self.packages.${pkgs.stdenv.hostPlatform.system}.osm-cli config.home.packages;
                    message = "osm-cli installation must follow osm skill selection";
                  }
                  {
                    assertion =
                      builtins.elem "paperless" selectedSkills
                      == builtins.elem self.packages.${pkgs.stdenv.hostPlatform.system}.paperless-cli
                        config.home.packages;
                    message = "paperless-cli installation must follow paperless skill selection";
                  }
                  {
                    assertion =
                      builtins.elem "security-audit" selectedSkills == builtins.elem pkgs.nodejs config.home.packages;
                    message = "nodejs installation must follow security-audit skill selection";
                  }
                ];
              }
            )
          ];
        };

      treefmt = eachSystem (
        pkgs:
        let
          statix-fix = pkgs.writeShellScriptBin "statix-fix" ''
            for file in "$@"; do
              ${pkgs.lib.getExe pkgs.statix} fix "$file"
            done
          '';
        in
        pkgs.treefmt.withConfig {
          runtimeInputs = [
            pkgs.deadnix
            pkgs.nixfmt-rs
            pkgs.prettier
            statix-fix
          ];

          settings.global.excludes = [
            "*.gitignore"
            "LICENSE"
            "flake.lock"
            "result"
            "**/result"
            "skills/socratic-tutor/**"
          ];

          settings.formatter = {
            nixfmt = {
              command = "nixfmt";
              includes = [ "*.nix" ];
            };
            deadnix = {
              command = "deadnix";
              options = [ "--edit" ];
              includes = [ "*.nix" ];
            };
            statix = {
              command = "statix-fix";
              includes = [ "*.nix" ];
            };
            prettier = {
              command = "prettier";
              options = [ "--write" ];
              includes = [
                "*.cjs"
                "*.css"
                "*.html"
                "*.js"
                "*.json"
                "*.json5"
                "*.jsx"
                "*.md"
                "*.mdx"
                "*.mjs"
                "*.scss"
                "*.ts"
                "*.tsx"
                "*.vue"
                "*.yaml"
                "*.yml"
              ];
            };
          };
        }
      );

    in
    {
      packages = eachSystem (pkgs: {
        default = package pkgs;
        ai-tells = aiTellsPackage pkgs;
        pi-fetch-extract = fetchExtractPackage pkgs;
        osm-cli = osmCliPackage pkgs;
        paperless-cli = paperlessCliPackage pkgs;
      });

      checks = eachSystem (pkgs: {
        package = package pkgs;
        ai-tells = aiTellsPackage pkgs;
        pi-fetch-extract = fetchExtractPackage pkgs;
        osm-cli = osmCliPackage pkgs;
        paperless-cli = paperlessCliPackage pkgs;
        home-manager = (homeConfiguration pkgs extensions skills).activationPackage;
        home-manager-no-fetch =
          (homeConfiguration pkgs (builtins.filter (name: name != "fetch") extensions) skills)
          .activationPackage;
        home-manager-no-wiki =
          (homeConfiguration pkgs (builtins.filter (name: name != "llm-wiki") extensions) skills)
          .activationPackage;
        home-manager-no-ai-tells =
          (homeConfiguration pkgs extensions (builtins.filter (name: name != "ai-tells") skills))
          .activationPackage;
        home-manager-no-osm =
          (homeConfiguration pkgs extensions (builtins.filter (name: name != "osm") skills))
          .activationPackage;
        home-manager-no-paperless =
          (homeConfiguration pkgs extensions (builtins.filter (name: name != "paperless") skills))
          .activationPackage;
        home-manager-no-security-audit =
          (homeConfiguration pkgs extensions (builtins.filter (name: name != "security-audit") skills))
          .activationPackage;
        extension-tests =
          pkgs.runCommand "pi-pack-extension-tests"
            {
              nativeBuildInputs = [
                pkgs.bun
                pkgs.git
                (fetchExtractPackage pkgs)
              ];
            }
            ''
              cp -r ${self} source
              chmod -R u+w source
              cd source
              HOME=$TMPDIR bun --preload ./nix/test/preload.ts ./nix/test/run.ts
              touch $out
            '';
        pi-compatibility =
          pkgs.runCommand "pi-pack-pi-compatibility"
            { nativeBuildInputs = [ llm-agents.packages.${pkgs.stdenv.hostPlatform.system}.pi ]; }
            ''
              cp -r ${self} source
              chmod -R u+w source
              cd source

              mkdir -p "$TMPDIR/home" "$TMPDIR/agent"
              extensions=()
              for extension in extensions/*/index.ts; do
                extensions+=(--extension "$PWD/$extension")
              done
              prompts=()
              for prompt in prompts/*.md; do
                prompts+=(--prompt-template "$PWD/$prompt")
              done
              skills=()
              for skill in skills/*; do
                if [ -f "$skill/SKILL.md" ]; then
                  skills+=(--skill "$PWD/$skill")
                fi
              done
              themes=()
              for theme in themes/*.json; do
                themes+=(--theme "$PWD/$theme")
              done

              for theme in themes/*.json; do
                theme_name=$(basename "$theme" .json)
                printf '%s\n' '{"type":"get_commands","id":"smoke"}' |
                  HOME="$TMPDIR/home" PI_CODING_AGENT_DIR="$TMPDIR/agent" \
                    pi --offline --mode rpc --no-session --no-approve \
                      --no-extensions "''${extensions[@]}" \
                      --no-skills "''${skills[@]}" \
                      --no-prompt-templates "''${prompts[@]}" \
                      --no-themes "''${themes[@]}" --use-theme "$theme_name" \
                      --no-context-files > "$TMPDIR/pi-rpc.jsonl" 2> "$TMPDIR/pi-rpc.err"

                grep -q '"id":"smoke".*"success":true' "$TMPDIR/pi-rpc.jsonl"
                if grep -Eqi '(error|failed|invalid|collision|warning:.*(theme|extension|skill|prompt))' "$TMPDIR/pi-rpc.err"; then
                  cat "$TMPDIR/pi-rpc.err" >&2
                  exit 1
                fi
              done
              touch $out
            '';
        formatting = treefmt.${pkgs.stdenv.hostPlatform.system}.check self;
      });

      lib = {
        inherit
          skills
          prompts
          extensions
          themes
          ;
      };

      homeModules.default = import ./nix/home-manager.nix {
        inherit
          self
          extensions
          skills
          prompts
          themes
          ;
      };

      formatter = treefmt;

      # nixbot scheduled effects
      herculesCI = import ./nix/effects.nix {
        pkgs = nixpkgs.legacyPackages.x86_64-linux;
        inherit nixbot;
      };
    };
}
