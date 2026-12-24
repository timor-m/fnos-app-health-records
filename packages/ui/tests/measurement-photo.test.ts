import { expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import DateTimePicker from '../src/components/DateTimePicker.vue';
import PhotoImport from '../src/components/MeasurementPhotoImport.vue';

const upload = vi.hoisted(() => vi.fn());
vi.mock('../src/utils/api', () => ({ requestUpload: upload }));
vi.mock('../src/composables/useAppContext', () => ({
  useAppContext: () => ({ notifyDataChanged: vi.fn() }),
}));

it('previews each file, blocks duplicates and missing time, preserves original candidates after edits', async () => {
  let serial = 0;
  vi.stubGlobal('URL', { createObjectURL: () => String(++serial), revokeObjectURL: vi.fn() });
  const wrapper = mount(PhotoImport, { props: { memberId: 'member', relatedRecords: [] } });
  try {
    upload.mockResolvedValue({
      token: 'token',
      digest: 'same',
      metadata: { taken: '2025-01-01T10:00' },
      review: ['vital_pulse'],
      referenceTime: '2025-01-01T10:01',
      time: '',
      values: { vital_pulse: 75 },
    });
    void wrapper.vm.append([new File(['a'], 'a.jpg'), new File(['b'], 'b.jpg')]);
    await flushPromises();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain('图片重复');
    expect(wrapper.text()).toContain('请对照原图核实');
    expect(wrapper.text()).toContain('可能为水印');
    expect(wrapper.getComponent(DateTimePicker).props('modelValue')).toBe("2025-01-01T10:00");
    expect(wrapper.get('.primary-button').attributes("disabled")).toBeUndefined();
    wrapper.getComponent(DateTimePicker).vm.$emit('update:modelValue', '2025-01-02T10:00');
    await wrapper.findAll('input[type=number]')[2].setValue('70');
    await wrapper.get('.primary-button').trigger('click');
    await flushPromises();
    const form = upload.mock.calls[2][1];
    expect(form.get('action')).toBe('confirm');
    expect(form.get('files').name).toBe('a.jpg');
    expect(JSON.parse(form.get('confirmation'))).toMatchObject({
      token: 'token',
      timeSource: 'manual',
      preview: { values: { vital_pulse: 75 } },
      values: { vital_pulse: 70 },
    });
    expect(wrapper.text()).toContain('已保存');
  } finally {
    wrapper.unmount();
    vi.unstubAllGlobals();
  }
});

it('requires a fresh check after edits and waits for the whole batch', async () => {
  upload.mockReset();
  let serial = 0;
  vi.stubGlobal('URL', { createObjectURL: () => String(++serial), revokeObjectURL: vi.fn() });
  const wrapper = mount(PhotoImport, { props: { memberId: 'member', relatedRecords: [] } });
  try {
    const preview = {
      token: 'a',
      digest: 'a',
      metadata: {},
      time: '2025-01-01T10:00',
      values: { vital_pulse: 75 },
    };
    let finish!: (result: unknown) => void;
    upload.mockResolvedValueOnce(preview).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    void wrapper.vm.append([new File(['a'], 'a.jpg'), new File(['b'], 'b.jpg')]);
    await flushPromises();
    const first = wrapper.findAll('article')[0];
    expect(first.get('.primary-button').attributes('disabled')).toBeDefined();
    finish({ ...preview, digest: 'b' });
    await flushPromises();
    expect(first.text()).toContain('第 2 张');
    await first.get('input[type=checkbox]').setValue(true);
    expect(first.get('.primary-button').attributes('disabled')).toBeUndefined();
    await first.findAll('input[type=number]')[2].setValue('78');
    expect(first.get('.primary-button').attributes('disabled')).toBeDefined();
    expect(upload).toHaveBeenCalledTimes(2);
  } finally {
    wrapper.unmount();
    vi.unstubAllGlobals();
  }
});

it('uses upload time without false collisions and retries only failed saves',async()=>{
  upload.mockReset();
  let serial=0;
  vi.stubGlobal('URL',{createObjectURL:()=>String(++serial),revokeObjectURL:vi.fn()});
  const wrapper=mount(PhotoImport,{props:{memberId:'member',relatedRecords:[]}});
  try {
    const base={token:'token',metadata:{},time:'',uploadedAt:'2025-01-01T08:00:00Z'};
    upload.mockResolvedValueOnce({...base,digest:'one',values:{vital_pulse:70}})
      .mockResolvedValueOnce({...base,digest:'two',values:{vital_pulse:71}})
      .mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('提交失败')).mockResolvedValueOnce({});
    await wrapper.vm.append([new File(['1'],'a.jpg'),new File(['2'],'b.jpg')]);
    expect(wrapper.text()).toContain('时间待核实');
    expect(wrapper.text()).not.toContain('测量时间相同');
    expect(wrapper.get('.batch-save').attributes('disabled')).toBeDefined();
    await wrapper.get('input[type=checkbox]').setValue(true);
    await wrapper.get('.batch-save').trigger('click');
    await flushPromises();
    expect(upload).toHaveBeenCalledTimes(4);
    expect(JSON.parse(upload.mock.calls[2][1].get('confirmation')).timeSource).toBe('upload');
    expect(wrapper.text()).toContain('提交失败');
    await wrapper.get('input[type=checkbox]').setValue(true);
    await wrapper.get('.batch-save').trigger('click');
    await flushPromises();
    expect(upload).toHaveBeenCalledTimes(5);
    expect(upload.mock.calls[4][1].get('files').name).toBe('b.jpg');
    expect(wrapper.find('.batch-save').exists()).toBe(false);
  } finally {
    wrapper.unmount();
    vi.unstubAllGlobals();
  }
});
