import type { ReactNode } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { BrandIcon } from "../lib/brand-icons";
import type { EntryIconSource } from "../lib/entry-icon";
import { useEntryIcon } from "../lib/use-entry-icon";
import { mono, type Theme, useStyles, useTheme } from "../theme";
import { Icon, type IconName } from "./icon";

export type SiteTileKind =
  | "login"
  | "wifi"
  | "card"
  | "globe"
  | "vault"
  | "laptop"
  | "key"
  | "bank"
  | "note"
  | "server"
  | "api"
  | "id";

/** The glyph each kind shows; the older kinds are named for their glyph. */
const kindGlyph: Record<Exclude<SiteTileKind, "login">, IconName> = {
  wifi: "wifi",
  card: "card",
  globe: "globe",
  vault: "vault",
  laptop: "laptop",
  key: "key",
  bank: "vault",
  note: "note",
  server: "laptop",
  api: "key",
  id: "shield",
};

type SiteTileProps = {
  kind?: SiteTileKind;
  /** Initials shown for a login. */
  letters?: string;
  size?: "md" | "lg" | "xl";
  /**
   * Where to look for a real icon (app, brand or site). Only used for a login; when nothing
   * is found the letters show.
   */
  icon?: EntryIconSource;
  /** Marks the tile as a folder: a small folder badge over its bottom-right corner. */
  folder?: boolean;
  /** The background behind the tile, for the badge's ring. Defaults to the row colour. */
  ringColor?: string;
};

const iconSize = { md: 22, lg: 30, xl: 44 } as const;
const iconStroke = { md: 1.8, lg: 1.6, xl: 1.5 } as const;
const tileSize = { md: 40, lg: 56, xl: 88 } as const;

/** Rounded tile with a site's icon, initials or a kind icon. */
export function SiteTile({ folder, ringColor, ...props }: SiteTileProps) {
  const { icon, kind = "login" } = props;
  const tile =
    icon && kind === "login" ? (
      <IconTile {...props} icon={icon} />
    ) : (
      <PlainTile {...props} />
    );
  if (!folder) return tile;
  return (
    <FolderMark size={props.size ?? "md"} ringColor={ringColor}>
      {tile}
    </FolderMark>
  );
}

/** The tile with an 18 px folder badge on its bottom-right corner, ringed in the row colour. */
function FolderMark({
  size,
  ringColor,
  children,
}: {
  size: "md" | "lg" | "xl";
  ringColor?: string;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const offset = size === "md" ? -7 : -5;
  return (
    <View>
      {children}
      <View
        style={[
          styles.ring,
          {
            right: offset,
            bottom: offset,
            backgroundColor: ringColor ?? colors.surfaceContainer,
          },
        ]}
      >
        <View style={styles.badge}>
          <Icon
            name="folder"
            size={11}
            strokeWidth={2}
            color={colors.onPrimaryContainer}
          />
        </View>
      </View>
    </View>
  );
}

function IconTile({
  icon,
  ...rest
}: SiteTileProps & { icon: EntryIconSource }) {
  const resolved = useEntryIcon(icon);
  if (!resolved.icon) return <PlainTile {...rest} />;
  return (
    <ImageTile
      size={rest.size ?? "md"}
      icon={resolved.icon}
      onBroken={resolved.onBroken}
    />
  );
}

/** Light colours would vanish on the white tile; fall back to a dark grey. */
function brandFill(brand: BrandIcon): string {
  const r = Number.parseInt(brand.hex.slice(0, 2), 16);
  const g = Number.parseInt(brand.hex.slice(2, 4), 16);
  const b = Number.parseInt(brand.hex.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.85 ? "#3C4043" : `#${brand.hex}`;
}

type ImageTileProps = {
  size: "md" | "lg" | "xl";
  icon: NonNullable<ReturnType<typeof useEntryIcon>["icon"]>;
  onBroken: () => void;
};

/** White tile with a thin ring and the icon at 60% of the tile. */
function ImageTile({ size, icon, onBroken }: ImageTileProps) {
  const styles = useStyles(makeStyles);
  const inner = Math.round(tileSize[size] * 0.6);
  if (icon.kind === "app") {
    // An installed app's launcher icon is already shaped art: fill the tile edge to edge.
    return (
      <View style={[styles.tile, styles[size], styles.appTile]}>
        <Image
          source={{ uri: icon.uri }}
          style={styles.appImage}
          resizeMode="cover"
          onError={onBroken}
        />
      </View>
    );
  }
  return (
    <View style={[styles.tile, styles[size], styles.image]}>
      {icon.kind === "brand" ? (
        <Svg width={inner} height={inner} viewBox="0 0 24 24">
          <Path d={icon.icon.path} fill={brandFill(icon.icon)} />
        </Svg>
      ) : (
        <Image
          source={{ uri: icon.uri }}
          style={{ width: inner, height: inner }}
          resizeMode="contain"
          onError={onBroken}
        />
      )}
    </View>
  );
}

function PlainTile({
  kind = "login",
  letters = "",
  size = "md",
}: SiteTileProps) {
  const { colors } = useTheme();
  const styles = useStyles(makeStyles);
  const tertiary = kind === "wifi" || kind === "note" || kind === "api";
  const secondary = kind === "card" || kind === "bank" || kind === "id";
  const tone = tertiary ? styles.wifi : secondary ? styles.card : styles.login;
  const fg = tertiary
    ? colors.onTertiaryContainer
    : secondary
      ? colors.onSecondaryContainer
      : colors.onPrimaryContainer;

  return (
    <View style={[styles.tile, styles[size], tone]}>
      {kind === "login" ? (
        <Text
          style={[
            styles.letters,
            size !== "md" && styles.lettersLg,
            { color: fg },
          ]}
        >
          {letters}
        </Text>
      ) : (
        <Icon
          name={kindGlyph[kind]}
          size={iconSize[size]}
          strokeWidth={iconStroke[size]}
          color={fg}
        />
      )}
    </View>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    tile: { alignItems: "center", justifyContent: "center" },
    md: { width: 40, height: 40, borderRadius: radii.md },
    lg: { width: 56, height: 56, borderRadius: radii.lg },
    xl: { width: 88, height: 88, borderRadius: 26 },
    image: {
      backgroundColor: colors.white,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    ring: {
      position: "absolute",
      width: 22,
      height: 22,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    badge: {
      width: 18,
      height: 18,
      borderRadius: 6,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primaryContainer,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    appTile: { overflow: "hidden" },
    appImage: { width: "100%", height: "100%" },
    login: { backgroundColor: colors.primaryContainer },
    wifi: { backgroundColor: colors.tertiaryContainer },
    card: { backgroundColor: colors.secondaryContainer },
    letters: mono(15, { weight: 500, tracking: -0.02 }),
    lettersLg: { fontSize: 20 },
  });
