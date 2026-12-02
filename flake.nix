{
  description = "inlark Rust desktop development shell";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { nixpkgs, ... }: {
    devShells = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (system:
      let pkgs = import nixpkgs { inherit system; };
      in {
        default = pkgs.mkShell {
          nativeBuildInputs = with pkgs; [ nodejs_24 pnpm_12 cargo rustc pkg-config ];
          buildInputs = with pkgs; [ openssl glib gtk3 webkitgtk_4_1 libxdo ];
        };
      });
  };
}
