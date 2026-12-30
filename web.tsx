import { Button, Field, Input, Notice, Stack, Table, Text } from "@earendil-works/elanor-react";
import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  type Access,
  ErrorLine,
  KeyIcon,
  RowHeading,
  RowList,
  type ThingSettingsProps,
  thingPage,
  useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { thingMention } from "@earendil-works/pi-roam/v1/web/mentions";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { formatEpoch } from "@igouss/pi-roam-kit/form";
import { SectionTable, useIsOwner, useSafeAction } from "@igouss/pi-roam-kit/web";
import { useState } from "react";
import { type SecretEntryMeta, SecretStoreThing } from "./contract.ts";
import { messages } from "./messages.ts";

const STORE_SETTINGS_READ = ["entries", "systemMountCount"] as const;
type ManageHandle = Access<typeof SecretStoreThing.contract, "manage">;

function SecretStoreSettingsView({
  entries,
  systemMountCount,
  manage,
  readOnly,
}: {
  readonly entries: readonly SecretEntryMeta[];
  readonly systemMountCount: number;
  readonly manage: ManageHandle | undefined;
  readonly readOnly: boolean;
}) {
  const { t } = useMessages(messages);
  const isOwner = useIsOwner(readOnly);
  const saveAction = useSafeAction(manage);
  const deleteAction = useSafeAction(manage);
  const refreshAction = useSafeAction(manage);

  const [keyInput, setKeyInput] = useState("");
  const [valueInput, setValueInput] = useState("");
  const [descInput, setDescInput] = useState("");
  const [notice, setNotice] = useState<string>();

  const systemEntries = entries.filter((e) => e.namespace === "system");
  const managedEntries = entries.filter((e) => e.namespace === "pi-roam");

  const handleSave = () => {
    if (!(manage && isOwner)) {
      return;
    }
    const cleanKey = keyInput.trim().toLowerCase();
    if (cleanKey.length === 0 || valueInput.length === 0) {
      return;
    }
    setNotice(undefined);
    saveAction.invoke(
      (ctx) =>
        manage.setManaged(
          {
            key: cleanKey,
            value: valueInput,
            description: descInput.trim(),
          },
          ctx,
        ),
      () => {
        setValueInput("");
        setNotice(t("savedNotice"));
      },
    );
  };

  const handleDelete = (key: string) => {
    if (!(manage && isOwner)) {
      return;
    }
    setNotice(undefined);
    deleteAction.invoke(
      (ctx) => manage.deleteManaged({ key }, ctx),
      () => {
        setNotice(t("deletedNotice"));
      },
    );
  };

  const handleRefresh = () => {
    if (!(manage && isOwner)) {
      return;
    }
    setNotice(undefined);
    refreshAction.invoke(
      (ctx) => manage.refreshSystem({}, ctx),
      () => {
        setNotice(t("refreshedNotice"));
      },
    );
  };

  const prefillRotate = (entry: SecretEntryMeta) => {
    setKeyInput(entry.key);
    setDescInput(entry.description);
    setValueInput("");
  };

  return (
    <Stack align="stretch" gap="medium">
      {notice === undefined ? null : (
        <Notice.Root live semantic="information">
          <Notice.Icon />
          <Notice.Title>{notice}</Notice.Title>
        </Notice.Root>
      )}
      {saveAction.error ? <ErrorLine text={saveAction.error} /> : null}
      {deleteAction.error ? <ErrorLine text={deleteAction.error} /> : null}
      {refreshAction.error ? <ErrorLine text={refreshAction.error} /> : null}

      <Stack align="stretch" gap="xSmall">
        <SectionTable
          emptyText={t("sectionSystemEmpty")}
          heading={`${t("sectionSystemTitle")} (${String(systemMountCount)})`}
          isEmpty={systemEntries.length === 0}
        >
          <Table.Head>
            <Table.Row>
              <Table.HeaderCell>{t("colKey")}</Table.HeaderCell>
              <Table.HeaderCell>{t("colSource")}</Table.HeaderCell>
              <Table.HeaderCell>{t("colUpdated")}</Table.HeaderCell>
              <Table.HeaderCell>{t("colMode")}</Table.HeaderCell>
            </Table.Row>
          </Table.Head>
          <Table.Body>
            {systemEntries.map((entry) => (
              <Table.Row key={`sys:${entry.key}`}>
                <Table.Cell>
                  <Text>system:{entry.key}</Text>
                </Table.Cell>
                <Table.Cell>
                  <Text>{entry.source}</Text>
                </Table.Cell>
                <Table.Cell>
                  <Text>{formatEpoch(entry.updatedAt, t("never"))}</Text>
                </Table.Cell>
                <Table.Cell>
                  <Text>{t("badgeReadOnly")}</Text>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </SectionTable>
        <Text>{t("sectionSystemHelp")}</Text>
        {isOwner && manage !== undefined ? (
          <Stack align="center" direction="row" gap="small">
            <Button disabled={refreshAction.pending} hierarchy="secondary" onClick={handleRefresh}>
              {t("refreshButton")}
            </Button>
          </Stack>
        ) : null}
      </Stack>

      <Stack align="stretch" gap="xSmall">
        <SectionTable
          emptyText={t("sectionManagedEmpty")}
          heading={t("sectionManagedTitle")}
          isEmpty={managedEntries.length === 0}
        >
          <Table.Head>
            <Table.Row>
              <Table.HeaderCell>{t("colKey")}</Table.HeaderCell>
              <Table.HeaderCell>{t("colDescription")}</Table.HeaderCell>
              <Table.HeaderCell>{t("colUpdated")}</Table.HeaderCell>
              <Table.HeaderCell>{t("colActions")}</Table.HeaderCell>
            </Table.Row>
          </Table.Head>
          <Table.Body>
            {managedEntries.map((entry) => (
              <Table.Row key={`pi:${entry.key}`}>
                <Table.Cell>
                  <Text>pi-roam:{entry.key}</Text>
                </Table.Cell>
                <Table.Cell>
                  <Text>{entry.description || "—"}</Text>
                </Table.Cell>
                <Table.Cell>
                  <Text>{formatEpoch(entry.updatedAt, t("never"))}</Text>
                </Table.Cell>
                <Table.Cell>
                  {isOwner && manage !== undefined ? (
                    <Stack align="center" direction="row" gap="xSmall">
                      <Button hierarchy="secondary" onClick={() => prefillRotate(entry)}>
                        {t("rotateButton")}
                      </Button>
                      <Button
                        disabled={deleteAction.pending}
                        hierarchy="secondary"
                        onClick={() => handleDelete(entry.key)}
                      >
                        {t("deleteButton")}
                      </Button>
                    </Stack>
                  ) : (
                    <Text>{t("badgeManaged")}</Text>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </SectionTable>
        <Text>{t("sectionManagedHelp")}</Text>
      </Stack>

      {isOwner && manage !== undefined ? (
        <Stack align="stretch" gap="small">
          <RowHeading>{t("formTitle")}</RowHeading>
          <RowList>
            <Field.Root>
              <Field.Label>{t("keyLabel")}</Field.Label>
              <Input
                disabled={saveAction.pending}
                onValueChange={setKeyInput}
                placeholder={t("keyPlaceholder")}
                type="text"
                value={keyInput}
              />
            </Field.Root>
            <Field.Root>
              <Field.Label>{t("valueLabel")}</Field.Label>
              <Input
                disabled={saveAction.pending}
                onValueChange={setValueInput}
                placeholder={t("valuePlaceholder")}
                type="password"
                value={valueInput}
              />
            </Field.Root>
            <Field.Root>
              <Field.Label>{t("descriptionLabel")}</Field.Label>
              <Input
                disabled={saveAction.pending}
                onValueChange={setDescInput}
                placeholder={t("descriptionPlaceholder")}
                type="text"
                value={descInput}
              />
            </Field.Root>
          </RowList>
          <Stack align="center" direction="row" gap="small">
            <Button
              disabled={
                saveAction.pending || keyInput.trim().length === 0 || valueInput.length === 0
              }
              hierarchy="primary"
              onClick={handleSave}
            >
              {saveAction.pending ? t("savingButton") : t("saveButton")}
            </Button>
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  );
}

function SecretStoreSettings({
  held,
  readOnly,
}: ThingSettingsProps<typeof SecretStoreThing, typeof STORE_SETTINGS_READ>) {
  return (
    <SecretStoreSettingsView
      entries={held.data.entries}
      manage={held.can.manage}
      readOnly={readOnly}
      systemMountCount={held.data.systemMountCount}
    />
  );
}

export default defineFacet((_host, self) => {
  thingPage(self, SecretStoreThing, {
    title: messages.message("storeTitle"),
    icon: KeyIcon,
    views: [],
    configuration: true,
    settings: { component: SecretStoreSettings, read: STORE_SETTINGS_READ },
  });
  thingMention(self, SecretStoreThing, {
    title: messages.message("storeTitle"),
    icon: KeyIcon,
  });
  toolCard(self, agentTool(SecretStoreThing.name, "list-secrets"), {
    describe: () => ({
      kind: "read",
      verb: messages.message("cardListSecrets"),
    }),
  });
  toolCard(self, agentTool(SecretStoreThing.name, "has-secret"), {
    describe: () => ({
      kind: "read",
      verb: messages.message("cardHasSecret"),
    }),
  });
  self.contribute(Translations, messages.translations);
});
