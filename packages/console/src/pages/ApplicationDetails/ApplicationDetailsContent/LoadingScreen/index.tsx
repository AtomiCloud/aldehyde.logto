/**
 * AtomiCloud fork: the "Loading screen" section of an application. The loading screen lives in the
 * application's own `custom_data.loadingScreen` and saves on its own Save button, outside the
 * settings form. All text is inline English on purpose: no new phrases in packages/phrases.
 */
import { type ApplicationResponse, type LoaderType, loaderSizeRange } from '@logto/schemas';
import { useMemo, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { toast } from 'react-hot-toast';
import { useTranslation } from 'react-i18next';

import FormCard from '@/components/FormCard';
import Button from '@/ds-components/Button';
import ConfirmModal from '@/ds-components/ConfirmModal';
import DangerousRaw from '@/ds-components/DangerousRaw';
import FormField from '@/ds-components/FormField';
import Select from '@/ds-components/Select';
import TextInput from '@/ds-components/TextInput';
import useApi from '@/hooks/use-api';

import { type ApplicationForm } from '../utils';

import Preview from './Preview';
import styles from './index.module.scss';
import {
  type AnimationChoice,
  type LoaderForm,
  type LoadingScreenForm,
  customDataTextWithLoadingScreen,
  formFromCustomData,
  hasErrors,
  isSameForm,
  requestBody,
  validateForm,
} from './utils';

type Props = {
  readonly data: ApplicationResponse;
  readonly onApplicationUpdated: () => void | Promise<void>;
};

const raw = (text: string) => <DangerousRaw>{text}</DangerousRaw>;

const brandOptions = [
  { value: 'default', title: 'Deployment default' },
  { value: 'upstream', title: 'Upstream Logto' },
  { value: 'snatcherseal', title: 'SnatcherSeal' },
  { value: 'lazytax', title: 'LazyTax' },
] as const;

// The select cannot show an empty value, so "look default" is the word `default` here and `''` in the form.
const defaultChoice = 'default';
type Choice = AnimationChoice | typeof defaultChoice;
const toChoice = (value: AnimationChoice): Choice => (value === '' ? defaultChoice : value);
const fromChoice = (value: Choice | undefined): AnimationChoice =>
  value === undefined || value === defaultChoice ? '' : value;

const animationOptions: Array<{ value: Choice; title: string }> = [
  { value: defaultChoice, title: 'Look default' },
  { value: 'upstream', title: 'Upstream spinner' },
  { value: 'seal', title: 'Seal' },
  { value: 'wisp', title: 'Wisp' },
  { value: 'butterfly', title: 'Butterfly' },
  { value: 'image', title: 'Own picture' },
];

const fallbackOptions = animationOptions.filter(({ value }) => value !== 'image');

const loaderLabels: Record<LoaderType, string> = {
  page: 'Full page',
  section: 'Section',
  button: 'Buttons and small spots',
};

const loaderTypeList: LoaderType[] = ['page', 'section', 'button'];

function LoadingScreen({ data, onApplicationUpdated }: Props) {
  const { t } = useTranslation(undefined, { keyPrefix: 'admin_console' });
  const api = useApi();
  const { getFieldState, getValues, setValue, resetField } = useFormContext<ApplicationForm>();
  const saved = useMemo(() => formFromCustomData(data.customData), [data.customData]);
  const [form, setForm] = useState<LoadingScreenForm>(saved);
  const [isSaving, setIsSaving] = useState(false);
  const [isResetOpen, setIsResetOpen] = useState(false);

  const errors = validateForm(form);
  const isDirty = !isSameForm(form, saved);

  const setLoader = (type: LoaderType, patch: Partial<LoaderForm>) => {
    setForm((current) => ({
      ...current,
      loaders: { ...current.loaders, [type]: { ...current.loaders[type], ...patch } },
    }));
  };

  // The settings form saves custom data in replace mode: keep its JSON text in step with this save.
  const syncSettingsForm = (value: Record<string, unknown> | undefined) => {
    const text = customDataTextWithLoadingScreen(getValues('customData'), value);

    if (text === undefined) {
      return;
    }

    const { isDirty: wasDirty } = getFieldState('customData');

    setValue('customData', text, { shouldDirty: wasDirty });

    if (!wasDirty) {
      resetField('customData', { defaultValue: text });
    }
  };

  const send = async (body: ReturnType<typeof requestBody>, next: LoadingScreenForm) => {
    setIsSaving(true);
    try {
      await api.patch(`api/applications/${data.id}/custom-data`, { json: body });
      setForm(next);
      syncSettingsForm(body.loadingScreen ?? undefined);
      await onApplicationUpdated();
      toast.success(t('general.saved'));
    } finally {
      setIsSaving(false);
      setIsResetOpen(false);
    }
  };

  const onSave = async () => {
    if (isSaving || hasErrors(errors)) {
      return;
    }

    await send(requestBody(form), form);
  };

  const onReset = async () => {
    await send({ loadingScreen: null }, formFromCustomData(undefined));
  };

  return (
    <FormCard title={raw('Loading screen')}>
      <div className={styles.content}>
        <div className={styles.intro}>
          Choose how this app&apos;s sign-in pages show that something is loading. Leave a choice on
          its default to keep the look&apos;s own drawing.
        </div>
        <FormField title={raw('Look')}>
          <Select
            value={form.brand}
            options={[...brandOptions]}
            onChange={(value) => {
              if (value) {
                setForm((current) => ({ ...current, brand: value }));
              }
            }}
          />
        </FormField>
        {loaderTypeList.map((type) => {
          const loader = form.loaders[type];
          const error = errors[type];

          return (
            <div key={type} className={styles.group}>
              <div className={styles.groupTitle}>{loaderLabels[type]}</div>
              <div className={styles.row}>
                <div className={styles.controls}>
                  <FormField title={raw('Animation')}>
                    <Select
                      value={toChoice(loader.animation)}
                      options={animationOptions}
                      onChange={(value) => {
                        setLoader(type, { animation: fromChoice(value) });
                      }}
                    />
                  </FormField>
                  <FormField title={raw('Size (px)')}>
                    <TextInput
                      type="number"
                      min={loaderSizeRange.min}
                      max={loaderSizeRange.max}
                      placeholder={`${loaderSizeRange.min} to ${loaderSizeRange.max}, blank = look default`}
                      value={loader.size}
                      error={error.size}
                      onChange={({ currentTarget }) => {
                        setLoader(type, { size: currentTarget.value });
                      }}
                    />
                  </FormField>
                  {loader.animation === 'image' && (
                    <>
                      <FormField title={raw('Picture URL')}>
                        <TextInput
                          placeholder="https://cdn.example.com/loader.webp"
                          value={loader.src}
                          error={error.src}
                          onChange={({ currentTarget }) => {
                            setLoader(type, { src: currentTarget.value });
                          }}
                        />
                      </FormField>
                      <FormField title={raw('Still picture URL (reduced motion), optional')}>
                        <TextInput
                          placeholder="https://cdn.example.com/loader-still.png"
                          value={loader.still}
                          error={error.still}
                          onChange={({ currentTarget }) => {
                            setLoader(type, { still: currentTarget.value });
                          }}
                        />
                      </FormField>
                      <FormField title={raw('Animation if the picture cannot load')}>
                        <Select
                          value={toChoice(loader.fallback)}
                          options={fallbackOptions}
                          onChange={(value) => {
                            const choice = fromChoice(value);
                            setLoader(type, { fallback: choice === 'image' ? '' : choice });
                          }}
                        />
                      </FormField>
                    </>
                  )}
                </div>
                <Preview type={type} form={form} />
              </div>
            </div>
          );
        })}
        <div className={styles.actions}>
          <Button
            type="primary"
            title={raw('Save')}
            isLoading={isSaving}
            disabled={!isDirty || hasErrors(errors)}
            onClick={onSave}
          />
          <Button
            title={raw('Discard changes')}
            disabled={!isDirty || isSaving}
            onClick={() => {
              setForm(saved);
            }}
          />
          <Button
            type="outlineDanger"
            title={raw('Reset to default')}
            disabled={isSaving}
            onClick={() => {
              setIsResetOpen(true);
            }}
          />
        </div>
      </div>
      <ConfirmModal
        isOpen={isResetOpen}
        isLoading={isSaving}
        title={raw('Reset loading screen')}
        confirmButtonText={raw('Reset')}
        onCancel={() => {
          setIsResetOpen(false);
        }}
        onConfirm={onReset}
      >
        {raw('This app goes back to the deployment default loading screen.')}
      </ConfirmModal>
    </FormCard>
  );
}

export default LoadingScreen;
