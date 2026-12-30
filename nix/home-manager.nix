{
  self,
  extensions,
  skills,
  prompts,
  themes,
}:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.programs.pi-pack;

  agentDir =
    let
      configDir = config.programs.pi-coding-agent.configDir or null;
    in
    if configDir != null then
      lib.removePrefix "${config.home.homeDirectory}/" (lib.removeSuffix "/" configDir)
    else
      ".pi/agent";

  resourceEntries =
    target: source: names:
    lib.listToAttrs (
      map (name: {
        name = "${target}/${name}";
        value.source = source + "/${name}";
      }) names
    );

  resourcePackages = {
    extensions.fetch = [ cfg.package.pi-fetch-extract ];
    extensions.llm-wiki = [ pkgs.git ];
    skills.ai-tells = [ cfg.package.ai-tells ];
    skills.osm = [ cfg.package.osm-cli ];
    skills.paperless = [ cfg.package.paperless-cli ];
    skills.security-audit = [ pkgs.nodejs ];
  };
in
{
  options.programs.pi-pack = {
    enable = lib.mkEnableOption "pi-pack resources";

    package = lib.mkOption {
      type = lib.types.attrsOf lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system};
      description = "pi-pack package set for the current system";
    };

    extensions = lib.mkOption {
      type = lib.types.listOf (lib.types.enum extensions);
      default = extensions;
      description = "Extensions to deploy";
    };

    skills = lib.mkOption {
      type = lib.types.listOf (lib.types.enum skills);
      default = skills;
      description = "Skills to deploy";
    };

    prompts = lib.mkOption {
      type = lib.types.listOf (lib.types.enum prompts);
      default = prompts;
      description = "Prompts to deploy";
    };

    themes = lib.mkOption {
      type = lib.types.listOf (lib.types.enum themes);
      default = themes;
      description = "Themes to deploy";
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = lib.unique (
      lib.concatMap (name: resourcePackages.extensions.${name} or [ ]) cfg.extensions
      ++ lib.concatMap (name: resourcePackages.skills.${name} or [ ]) cfg.skills
    );

    home.file =
      resourceEntries "${agentDir}/extensions" (self + "/extensions") cfg.extensions
      // resourceEntries "${agentDir}/skills" (self + "/skills") cfg.skills
      // resourceEntries "${agentDir}/prompts" (self + "/prompts") cfg.prompts
      // resourceEntries "${agentDir}/themes" (self + "/themes") cfg.themes;
  };
}
