import { h, icon } from '../ui.js';

const ITEMS = [
  ['image', 'Ảnh', 'Cắt, chỉnh và gửi ảnh vào các khe của màn', 'image'],
  ['weather', 'Thời tiết', 'Dự báo hôm nay và mấy ngày tới', 'weather'],
  ['todo', 'Việc cần làm', 'Danh sách việc hiện trên màn', 'todo'],
];

export default {
  title: 'Nội dung',
  mount(main) {
    main.append(
      h('div', { class: 'card' },
        h('div', { class: 'list' }, ITEMS.map(([id, name, desc, ic]) =>
          h('a', { href: `#${id}` }, icon(ic), h('span', { class: 'grow' }, h('strong', {}, name), h('br'), h('span', { class: 'muted' }, desc)), icon('chevron', 20))))),
      h('p', { class: 'muted' }, 'Nội dung ở đây được vẽ thành ảnh và thay đồng hồ đang hiện. Màn không tự cập nhật: muốn số liệu mới, mở trang và gửi lại.'));
  },
};
